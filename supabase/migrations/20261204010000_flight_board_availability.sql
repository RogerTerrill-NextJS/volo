begin;

-- A bounded, aggregate-only read. Apply the current flight visibility rules
-- before reading accepted requests that ordinary viewers cannot enumerate.
create function public.get_flight_board_availability(p_flight_ids uuid[])
returns table(flight_id uuid, remaining_places integer)
language sql stable security definer set search_path = '' as $$
 select f.id, f.pilot_places - (
  select count(*)::integer from public.flight_requests r
  where r.flight_id=f.id and r.status='accepted'
 )
 from public.flights f
 where cardinality(p_flight_ids) between 1 and 50
  and f.id=any(p_flight_ids)
  and f.status='open' and f.departure_at>statement_timestamp()
  and f.moderated_at is null
  and exists(select 1 from public.memberships m where m.user_id=(select auth.uid()) and m.status='active')
  and (f.visibility='NETWORK' or flight_private.viewer_has_private_access(f.id));
$$;
revoke all on function public.get_flight_board_availability(uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.get_flight_board_availability(uuid[]) to authenticated;
comment on function public.get_flight_board_availability(uuid[]) is
 'Remaining joining places, derived from accepted requests, for up to 50 current visible upcoming flights. No requester identities or request records.';

-- Join permissions are cached by Realtime. Select the
-- currently eligible recipients at send time and send only to their own topics.
create policy flight_board_receive_refresh on realtime.messages for select to authenticated
using (
 extension='broadcast' and topic=(select realtime.topic())
 and topic='flight-board:member:'||(select auth.uid())::text
 and exists(select 1 from public.memberships m where m.user_id=(select auth.uid()) and m.status='active')
);

create function flight_private.broadcast_flight_board_refresh(target public.flights)
returns void language plpgsql security definer set search_path='' as $$
begin
 perform realtime.send('{}'::jsonb,'availability','flight-board:member:'||m.user_id::text,true)
 from public.memberships m
 where m.status='active' and (m.user_id=target.owner_id or (
  target.moderated_at is null and (target.visibility='NETWORK' or exists(
   select 1 from public.flight_recipients r where r.flight_id=target.id and r.user_id=m.user_id
  ))
 ));
exception when others then
 -- Seat mutations remain authoritative if the optional live delivery fails.
 raise warning 'Flight Board refresh signal unavailable';
end;
$$;

create function flight_private.refresh_board_after_request()
returns trigger language plpgsql security definer set search_path='' as $$
declare flight public.flights; target_id uuid;
begin
 if tg_op='DELETE' then
  if old.status<>'accepted' then return null; end if;
  target_id:=old.flight_id;
 elsif tg_op='INSERT' then
  if new.status<>'accepted' then return null; end if;
  target_id:=new.flight_id;
 else
  if (old.status='accepted')=(new.status='accepted') then return null; end if;
  target_id:=new.flight_id;
 end if;
 select * into flight from public.flights where id=target_id and status='open' and departure_at>statement_timestamp();
 if found then perform flight_private.broadcast_flight_board_refresh(flight); end if;
 return null;
end;
$$;

create function flight_private.refresh_board_after_flight()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 -- Refresh the previous audience so that a cancellation or hide removes its card.
 if old.status='open' and old.departure_at>statement_timestamp() then
  perform flight_private.broadcast_flight_board_refresh(old);
 end if;
 if new.status='open' and new.departure_at>statement_timestamp()
  and (old.status<>'open' or old.departure_at<=statement_timestamp() or old.visibility is distinct from new.visibility) then
  perform flight_private.broadcast_flight_board_refresh(new);
 end if;
 return null;
end;
$$;

revoke all on function flight_private.broadcast_flight_board_refresh(public.flights),
 flight_private.refresh_board_after_request(),flight_private.refresh_board_after_flight()
 from public,anon,authenticated,service_role;

create trigger flight_requests_refresh_board after insert or update of status or delete on public.flight_requests
for each row execute function flight_private.refresh_board_after_request();
create trigger flights_refresh_board after update of pilot_places,status,visibility,moderated_at on public.flights
for each row when (
 old.pilot_places is distinct from new.pilot_places or old.status is distinct from new.status
 or old.visibility is distinct from new.visibility or old.moderated_at is distinct from new.moderated_at
) execute function flight_private.refresh_board_after_flight();

commit;
