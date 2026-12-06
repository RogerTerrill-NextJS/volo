-- Release the notification reader before this migration begins generating flight updates.
alter table public.notifications
 drop constraint notifications_event_type_check,
 drop constraint notifications_target_kind,
 add constraint notifications_event_type_check check(event_type in ('request_received','request_accepted','message_received','flight_updated')),
 add constraint notifications_target_kind check (
  (event_type in ('request_received','request_accepted','flight_updated') and request_id is not null and message_id is null)
  or (event_type='message_received' and message_id is not null and request_id is null)
 );

create or replace function notification_private.prepare_notification()
returns trigger language plpgsql security definer set search_path='' as $$
declare recipient uuid; request public.flight_requests%rowtype; message public.messages%rowtype;
 thread public.conversations%rowtype; key text; occurrence timestamptz;
begin
 if tg_op='UPDATE' then
  if (to_jsonb(new)-'read_at') is distinct from (to_jsonb(old)-'read_at')
   or old.read_at is not null or new.read_at is null then
   raise exception 'Notification metadata is immutable' using errcode='23514';
  end if;
  if (select auth.uid()) is distinct from old.recipient_id then
   raise exception 'Notification mark denied' using errcode='42501';
  end if;
  perform 1 from public.memberships where user_id=old.recipient_id and status='active' for share;
  if not found then raise exception 'Notification mark denied' using errcode='42501'; end if;
  new.read_at:=clock_timestamp();
  return new;
 end if;
 if new.read_at is not null then raise exception 'Notifications start unread' using errcode='23514'; end if;
 if new.event_type in ('request_received','request_accepted','flight_updated') and new.request_id is not null and new.message_id is null then
  -- Freeze the source occurrence through commit. Owning operations already use
  -- flight -> request -> membership; this adds no membership-to-source inversion.
  select * into request from public.flight_requests where id=new.request_id for share;
  if not found then raise exception 'Notification source unavailable' using errcode='23503'; end if;
  if (new.event_type='request_received' and request.status<>'pending')
   or (new.event_type in ('request_accepted','flight_updated') and request.status<>'accepted') then
   raise exception 'Notification source state mismatch' using errcode='23514';
  end if;
  if new.event_type='request_received' then
   select owner_id into recipient from public.flights where id=request.flight_id;
  else recipient:=request.requester_id; end if;
  -- The same request UUID may be withdrawn and resubmitted/reaccepted. Each
  -- server-owned status occurrence is distinct; retrying it keeps this key.
  occurrence:=request.status_changed_at;
  if new.event_type='flight_updated' then
   select updated_at into strict occurrence from public.flights where id=request.flight_id;
  end if;
  key:=new.event_type||':'||request.id::text||':'||to_char(occurrence at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"');
 elsif new.event_type='message_received' and new.message_id is not null and new.request_id is null then
  select * into message from public.messages where id=new.message_id for share;
  if not found then raise exception 'Notification source unavailable' using errcode='23503'; end if;
  select * into thread from public.conversations where id=message.conversation_id;
  if message.sender_id=thread.owner_id then recipient:=thread.requester_id;
  elsif message.sender_id=thread.requester_id then recipient:=thread.owner_id;
  else raise exception 'Notification participant mismatch' using errcode='23514'; end if;
  key:='message_received:'||message.id::text;
 else raise exception 'Notification target mismatch' using errcode='23514';
 end if;
 if new.recipient_id is not null and new.recipient_id<>recipient then
  raise exception 'Notification recipient mismatch' using errcode='23514';
 end if;
 perform 1 from public.memberships where user_id=recipient and status='active' for share;
 if not found then raise exception 'Notification recipient unavailable' using errcode='23514'; end if;
 new.recipient_id:=recipient;new.event_key:=key;new.created_at:=clock_timestamp();new.read_at:=null;
 return new;
end;$$;

create function notification_private.notify_accepted_flight_edit()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if (select auth.uid()) is distinct from new.owner_id then return null; end if;
 -- The edit holds the flight lock and applies the accepted-count and material-change gates.
 -- A retry or rejected edit never reaches this trigger with changed values.
 insert into public.notifications(event_type,request_id)
 select 'flight_updated', request.id
 from public.flight_requests request
 join public.memberships member on member.user_id=request.requester_id
 where request.flight_id=new.id and request.status='accepted' and member.status='active'
   and (new.visibility='NETWORK' or exists(
    select 1 from public.flight_recipients recipient
    where recipient.flight_id=new.id and recipient.user_id=request.requester_id
   ))
 order by member.user_id
 for share of member
 on conflict(recipient_id,event_key) do nothing;
 return null;
end;
$$;

revoke all on function notification_private.notify_accepted_flight_edit() from public,anon,authenticated,service_role;
create trigger flights_notify_accepted_edit
after update of notes,pilot_places on public.flights for each row
when (
 old.status='open' and new.status='open' and new.moderated_at is null
 and (old.notes is distinct from new.notes or old.pilot_places is distinct from new.pilot_places)
)
execute function notification_private.notify_accepted_flight_edit();

comment on column public.notifications.event_key is
 'Canonical server-derived identity, unique per recipient. Request events use the request status revision, flight updates use the flight revision and request UUID, and message events use the message UUID.';
