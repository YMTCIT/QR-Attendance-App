-- Keep PNG bytes outside the events table so event lists and Realtime updates stay small.
create table public.event_logos (
  event_id bigint primary key references public.events (id) on delete cascade,
  png bytea not null check (
    octet_length(png) between 33 and 2097152
    and substring(png from 1 for 16) = decode('89504e470d0a1a0a0000000d49484452', 'hex')
  ),
  version uuid not null default gen_random_uuid()
);

alter table public.event_logos enable row level security;
revoke all on public.event_logos from anon, authenticated;
grant select, insert, update, delete on public.event_logos to authenticated;

create policy "event logos: admin access"
  on public.event_logos for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

-- Event details and any logo change are committed together.
create function public.save_event(
  p_event_id bigint,
  p_name text,
  p_date date,
  p_venue text,
  p_logo_base64 text default null,
  p_remove_logo boolean default false
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_event_id bigint;
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_event_id is null then
    insert into public.events (name, date, venue)
    values (p_name, p_date, p_venue)
    returning id into v_event_id;
  else
    update public.events
       set name = p_name, date = p_date, venue = p_venue
     where id = p_event_id
    returning id into v_event_id;

    if not found then
      raise exception 'Event not found.' using errcode = 'P0002';
    end if;
  end if;

  if p_logo_base64 is not null then
    if length(p_logo_base64) > 2796204 then
      raise exception 'The PNG logo must be 2 MB or smaller.' using errcode = '22023';
    end if;

    insert into public.event_logos (event_id, png)
    values (v_event_id, decode(p_logo_base64, 'base64'))
    on conflict (event_id) do update
      set png = excluded.png, version = excluded.version;
  elsif p_remove_logo then
    delete from public.event_logos where event_id = v_event_id;
  end if;
end;
$$;

-- Enabled staff may read the active event's logo. Admins can also preview
-- logos for inactive events when editing them.
create function public.get_event_logo(p_event_id bigint)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_staff() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return (
    select encode(l.png, 'base64')
      from public.event_logos l
      join public.events e on e.id = l.event_id
     where e.id = p_event_id
       and (e.active or public.is_admin())
  );
end;
$$;

-- The version changes when a logo is replaced. Scanners fetch its bytes
-- separately, and only when the active logo changes.
drop function public.get_active_event();
create function public.get_active_event()
returns table (id bigint, name text, date date, venue text, logo_version uuid)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_staff() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return query
    select e.id, e.name, e.date, e.venue, l.version
      from public.events e
      left join public.event_logos l on l.event_id = e.id
     where e.active
     limit 1;
end;
$$;

revoke execute on function public.save_event(bigint, text, date, text, text, boolean) from public, anon, authenticated;
revoke execute on function public.get_event_logo(bigint) from public, anon, authenticated;
revoke execute on function public.get_active_event() from public, anon, authenticated;
grant execute on function public.save_event(bigint, text, date, text, text, boolean) to authenticated;
grant execute on function public.get_event_logo(bigint) to authenticated;
grant execute on function public.get_active_event() to authenticated;
