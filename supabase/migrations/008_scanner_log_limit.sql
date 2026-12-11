-- Limit the scanner list to the 20 most recent check-ins. Count separately
-- so only the displayed rows need to be joined to their attendee names.
create or replace function public.get_recent_check_ins(p_limit integer default 20)
returns table (attendance_id bigint, name text, scanned_at timestamptz, total bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_event_id bigint;
begin
  if not public.is_staff() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select e.id into v_event_id from public.events e where e.active;

  return query
    select recent.id, a.name, recent.scanned_at,
           (select count(*) from public.attendance at where at.event_id = v_event_id)
      from (
        select at.id, at.attendee_id, at.scanned_at
          from public.attendance at
         where at.event_id = v_event_id
         order by at.scanned_at desc, at.id desc
         limit least(greatest(coalesce(p_limit, 20), 1), 20)
      ) recent
      join public.attendees a on a.id = recent.attendee_id
     order by recent.scanned_at desc, recent.id desc;
end;
$$;
