begin;

alter table public.employees add constraint employee_establishment_key unique (owner_id, id);
alter table public.establishment_memberships
  add column employee_id uuid,
  add constraint membership_employee_site_fk
    foreign key (establishment_id, employee_id) references public.employees (owner_id, id)
    on delete set null (employee_id),
  add constraint manager_without_employee_link check (role = 'employee' or employee_id is null),
  add constraint employee_link_once unique (establishment_id, employee_id);

create table public.calendar_exceptions (
  id uuid primary key default gen_random_uuid(),
  establishment_id uuid not null references public.establishments(id),
  employee_id uuid,
  kind text not null check (kind in ('holiday', 'vacation', 'absence')),
  starts_on date not null,
  ends_on date not null check (ends_on >= starts_on and ends_on - starts_on <= 366),
  label text not null check (char_length(btrim(label)) between 1 and 120),
  constraint calendar_exception_employee_fk foreign key (establishment_id, employee_id)
    references public.employees (owner_id, id) on delete cascade,
  constraint calendar_exception_kind check ((kind = 'holiday') = (employee_id is null))
);
create index calendar_exceptions_by_week on public.calendar_exceptions (establishment_id, starts_on, ends_on);

create table public.schedule_publications (
  id uuid primary key default gen_random_uuid(),
  establishment_id uuid not null references public.establishments(id),
  week_start date not null check (extract(isodow from week_start) = 1),
  revision integer not null check (revision > 0),
  published_at timestamptz not null default now(),
  publisher uuid references auth.users(id) on delete set null,
  rules jsonb not null check (jsonb_typeof(rules) = 'object'),
  unique (establishment_id, week_start, revision),
  unique (establishment_id, id)
);

create table public.published_shifts (
  id uuid primary key default gen_random_uuid(),
  establishment_id uuid not null,
  publication_id uuid not null,
  employee_id uuid,
  employee_name text not null,
  day_index integer not null check (day_index between 0 and 6),
  slot text not null check (slot in ('day', 'night')),
  starts_at time not null,
  ends_at time not null check (ends_at <> starts_at),
  check (employee_id is not null or char_length(employee_name) > 0),
  foreign key (establishment_id, publication_id) references public.schedule_publications (establishment_id, id),
  foreign key (establishment_id, employee_id) references public.employees (owner_id, id) on delete set null (employee_id),
  unique (publication_id, employee_id, day_index)
);
create index published_shifts_employee on public.published_shifts (establishment_id, employee_id);

create table public.schedule_receipts (
  publication_id uuid not null references public.schedule_publications(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (publication_id, user_id)
);

alter table public.calendar_exceptions enable row level security;
alter table public.schedule_publications enable row level security;
alter table public.published_shifts enable row level security;
alter table public.schedule_receipts enable row level security;
revoke all on public.calendar_exceptions, public.schedule_publications, public.published_shifts, public.schedule_receipts
  from public, anon, authenticated;
grant select, insert, delete on public.calendar_exceptions to authenticated;
grant select on public.schedule_publications, public.published_shifts to authenticated;
grant select, insert on public.schedule_receipts to authenticated;

create policy calendar_manager on public.calendar_exceptions for all to authenticated
  using (establishment_id in (
    select establishment_id from public.establishment_memberships where user_id = (select auth.uid()) and role = 'manager'
  ))
  with check (establishment_id in (
    select establishment_id from public.establishment_memberships where user_id = (select auth.uid()) and role = 'manager'
  ));
create policy schedule_publications_member on public.schedule_publications for select to authenticated
  using (establishment_id in (
    select establishment_id from public.establishment_memberships where user_id = (select auth.uid())
  ));
create policy published_shifts_read on public.published_shifts for select to authenticated
  using (exists (
    select 1 from public.establishment_memberships as membership
    where membership.user_id = (select auth.uid()) and membership.establishment_id = published_shifts.establishment_id
      and (membership.role = 'manager' or membership.employee_id = published_shifts.employee_id)
  ));
create policy schedule_receipts_read on public.schedule_receipts for select to authenticated
  using (user_id = (select auth.uid()));
create policy schedule_receipts_insert on public.schedule_receipts for insert to authenticated
  with check (user_id = (select auth.uid()) and exists (
    select 1 from public.schedule_publications where id = publication_id
  ));

create function private.publish_schedule(p_establishment uuid, p_week date, p_rules jsonb, p_shifts jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  publication uuid;
  staged integer;
  created integer;
begin
  if jsonb_typeof(p_shifts) is distinct from 'array' or jsonb_array_length(p_shifts) > 500 then
    raise exception 'Invalid shifts' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.establishment_memberships
    where establishment_id = p_establishment and user_id = (select auth.uid()) and role = 'manager'
  ) then
    raise exception 'Publication forbidden' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtext(p_establishment::text), (p_week - date '2000-01-01'));
  insert into public.schedule_publications (establishment_id, week_start, revision, publisher, rules)
  select p_establishment, p_week, coalesce(max(revision), 0) + 1, (select auth.uid()), p_rules
  from public.schedule_publications where establishment_id = p_establishment and week_start = p_week
  returning id into publication;

  staged := jsonb_array_length(p_shifts);
  insert into public.published_shifts (establishment_id, publication_id, employee_id, employee_name, day_index, slot, starts_at, ends_at)
  select p_establishment, publication, employee.id, employee.name, shift.day_index, shift.slot, shift.starts_at, shift.ends_at
  from jsonb_to_recordset(p_shifts) as shift(employee_id uuid, day_index integer, slot text, starts_at time, ends_at time)
  join public.employees employee on employee.owner_id = p_establishment and employee.id = shift.employee_id;
  get diagnostics created = row_count;
  if created <> staged then
    raise exception 'Employee outside establishment' using errcode = '42501';
  end if;
  return publication;
end;
$$;
grant usage on schema private to authenticated;
revoke all on function private.publish_schedule(uuid, date, jsonb, jsonb) from public, anon;
grant execute on function private.publish_schedule(uuid, date, jsonb, jsonb) to authenticated;

create function public.publish_schedule(p_establishment uuid, p_week date, p_rules jsonb, p_shifts jsonb)
returns uuid language sql security invoker set search_path = '' as $$
  select private.publish_schedule(p_establishment, p_week, p_rules, p_shifts);
$$;
revoke all on function public.publish_schedule(uuid, date, jsonb, jsonb) from public, anon;
grant execute on function public.publish_schedule(uuid, date, jsonb, jsonb) to authenticated;

commit;
