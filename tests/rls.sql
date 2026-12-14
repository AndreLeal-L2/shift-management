begin;
insert into auth.users values ('a1000000-0000-0000-0000-000000000001'), ('a1000000-0000-0000-0000-000000000002');
insert into public.establishments values
 ('b1000000-0000-0000-0000-000000000001', 'Demo A'), ('b1000000-0000-0000-0000-000000000002', 'Demo B');
insert into public.employees (id, owner_id, name, role, max_hours) values
 ('c1000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000001', 'Fictional One', 'Kitchen', 40),
 ('c1000000-0000-0000-0000-000000000002', 'b1000000-0000-0000-0000-000000000001', 'Fictional Two', 'Counter', 40),
 ('c1000000-0000-0000-0000-000000000003', 'b1000000-0000-0000-0000-000000000002', 'Fictional Three', 'Counter', 40);
insert into public.establishment_memberships (establishment_id, user_id, role, employee_id) values
 ('b1000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', 'manager', null),
 ('b1000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000002', 'employee', 'c1000000-0000-0000-0000-000000000001');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a1000000-0000-0000-0000-000000000001', true);
do $$
begin
  if (select count(*) from public.employees) <> 2 then raise exception 'Unexpected manager visibility'; end if;
  begin
    insert into public.employees (owner_id, name, role, max_hours)
    values ('b1000000-0000-0000-0000-000000000002', 'Fictional Four', 'Floor', 10);
    raise exception 'Cross-establishment insert was accepted';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.employees set owner_id = 'b1000000-0000-0000-0000-000000000002';
    raise exception 'Employee tenant transfer was accepted';
  exception when insufficient_privilege then null;
  end;
  perform public.publish_schedule('b1000000-0000-0000-0000-000000000001', '2026-12-14',
    '{}', '[{"employee_id":"c1000000-0000-0000-0000-000000000001","day_index":0,"slot":"day","starts_at":"09:00","ends_at":"16:00"},
             {"employee_id":"c1000000-0000-0000-0000-000000000002","day_index":0,"slot":"night","starts_at":"16:00","ends_at":"23:00"}]');
  perform public.publish_schedule('b1000000-0000-0000-0000-000000000001', '2026-12-14', '{}', '[]');
  if (select max(revision) from public.schedule_publications) <> 2 then raise exception 'Revision history failed'; end if;
  begin
    update public.schedule_publications set revision = 100;
    raise exception 'Publication modification was accepted';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.consume_login_attempt(repeat('a',64),repeat('b',64));
    raise exception 'Authenticated role can consume login attempts';
  exception when insufficient_privilege then null;
  end;
end;
$$;
select set_config('request.jwt.claim.sub', 'a1000000-0000-0000-0000-000000000002', true);
do $$
begin
  if (select count(*) from public.employees) <> 0 then raise exception 'Staff can read the employee directory'; end if;
  if (select count(*) from public.published_shifts) <> 1 then raise exception 'Staff does not have exactly their own shift'; end if;
  if exists (select 1 from public.published_shifts where employee_name <> 'Fictional One') then raise exception 'Staff can read another employee'; end if;
  begin
    perform public.publish_schedule('b1000000-0000-0000-0000-000000000001','2026-12-14','{}','[]');
    raise exception 'Staff can publish';
  exception when insufficient_privilege then null;
  end;
end;
$$;
reset role;

set local role anon;
do $$
begin
  begin
    perform count(*) from public.published_shifts;
    raise exception 'Anonymous role can read the schedule';
  exception when insufficient_privilege then null;
  end;
end;
$$;
reset role;

set local role service_role;
do $$
begin
  for attempt in 1..8 loop
    if public.consume_login_attempt(repeat('c',64),repeat('d',64)) <> 0 then
      raise exception 'Login denied before exhausting the quota';
    end if;
  end loop;
  if public.consume_login_attempt(repeat('c',64),repeat('d',64)) <= 0 then
    raise exception 'Ninth attempt was not limited';
  end if;
end;
$$;
reset role;
rollback;
