begin;

create table public.establishments (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 120)
);

-- Preserve the owner IDs used by the legacy single-admin app.
insert into public.establishments (id, name)
select id, 'Relleno · ' || left(id::text, 8)
from (
  select owner_id as id from public.employees
  union
  select owner_id from public.sales_history
  union
  select '00000000-0000-0000-0000-000000000001'::uuid
) as previous_owners;

alter table public.employees
  alter column owner_id drop default,
  add constraint employees_establishment_fk foreign key (owner_id) references public.establishments(id);
alter table public.sales_history
  alter column owner_id drop default,
  add constraint sales_establishment_fk foreign key (owner_id) references public.establishments(id);

create table public.establishment_memberships (
  establishment_id uuid not null references public.establishments(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('manager', 'employee')),
  primary key (establishment_id, user_id)
);
create index establishment_memberships_by_user
  on public.establishment_memberships (user_id, establishment_id) include (role);

alter table public.establishments enable row level security;
alter table public.establishment_memberships enable row level security;
alter table public.employees enable row level security;
alter table public.sales_history enable row level security;

-- Remove existing permissive policies, including policies from older installations.
do $$
declare
  previous_policy record;
begin
  for previous_policy in
    select tablename, policyname from pg_policies
    where schemaname = 'public' and tablename in ('employees', 'sales_history')
  loop
    execute format('drop policy %I on public.%I', previous_policy.policyname, previous_policy.tablename);
  end loop;
end
$$;

revoke all on public.establishments, public.establishment_memberships, public.employees, public.sales_history
  from public, anon, authenticated;
grant select on public.establishments, public.establishment_memberships to authenticated, service_role;
grant select, delete on public.employees to authenticated;
grant insert (owner_id, name, role, max_hours, availability) on public.employees to authenticated;
grant update (name, role, max_hours, availability, updated_at) on public.employees to authenticated;
grant select on public.sales_history to authenticated;
grant insert (owner_id, recorded_at, sales) on public.sales_history to authenticated;

create policy memberships_read_own on public.establishment_memberships
  for select to authenticated using (user_id = (select auth.uid()));
create policy establishments_read_member on public.establishments
  for select to authenticated using (
    id in (select establishment_id from public.establishment_memberships where user_id = (select auth.uid()))
  );

create policy employees_manage_establishment on public.employees
  for all to authenticated
  using (owner_id in (
    select establishment_id from public.establishment_memberships
    where user_id = (select auth.uid()) and role = 'manager'
  ))
  with check (owner_id in (
    select establishment_id from public.establishment_memberships
    where user_id = (select auth.uid()) and role = 'manager'
  ));
create policy sales_manage_establishment on public.sales_history
  for all to authenticated
  using (owner_id in (
    select establishment_id from public.establishment_memberships
    where user_id = (select auth.uid()) and role = 'manager'
  ))
  with check (owner_id in (
    select establishment_id from public.establishment_memberships
    where user_id = (select auth.uid()) and role = 'manager'
  ));

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to service_role;
create table private.login_attempts (
  bucket text primary key,
  window_ends_at timestamptz not null,
  attempts integer not null check (attempts > 0)
);
create index login_attempts_expiry on private.login_attempts (window_ends_at);
alter table private.login_attempts enable row level security;
grant select, insert, update, delete on private.login_attempts to service_role;

create function public.consume_login_attempt(p_account_hash text, p_ip_hash text)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  current_time_at timestamptz := statement_timestamp();
  attempt_bucket record;
  attempt_count integer;
  bucket_ends_at timestamptz;
  retry_after integer := 0;
begin
  if p_account_hash is null or p_account_hash !~ '^[a-f0-9]{64}$'
    or p_ip_hash is null or p_ip_hash !~ '^[a-f0-9]{64}$' then
    raise exception 'Invalid login limit bucket' using errcode = '22023';
  end if;

  delete from private.login_attempts
  where bucket in (
    select bucket from private.login_attempts where window_ends_at <= current_time_at
    order by window_ends_at limit 50 for update skip locked
  );

  for attempt_bucket in
    select * from (values ('account:' || p_account_hash, 8), ('ip:' || p_ip_hash, 40)) as limits(key, maximum)
    order by key
  loop
    insert into private.login_attempts as existing (bucket, window_ends_at, attempts)
    values (attempt_bucket.key, current_time_at + interval '15 minutes', 1)
    on conflict (bucket) do update set
      attempts = case when existing.window_ends_at <= current_time_at then 1
        else least(existing.attempts + 1, attempt_bucket.maximum + 1) end,
      window_ends_at = case when existing.window_ends_at <= current_time_at then excluded.window_ends_at
        else existing.window_ends_at end
    returning attempts, window_ends_at into attempt_count, bucket_ends_at;

    if attempt_count > attempt_bucket.maximum then
      retry_after := greatest(retry_after, ceil(extract(epoch from bucket_ends_at - current_time_at))::integer);
    end if;
  end loop;
  return retry_after;
end;
$$;
revoke all on function public.consume_login_attempt(text, text) from public, anon, authenticated;
grant execute on function public.consume_login_attempt(text, text) to service_role;

commit;
