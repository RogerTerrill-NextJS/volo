-- VOLO-268. Uncompleted invitations keep their existing authority and create drafts.
-- Existing memberships and historical redemptions are preserved without backfill.
begin;

create type public.pilot_application_status as enum (
 'draft','pending_verification','under_review','additional_information_required','approved','declined'
);

create table public.pilot_applications (
 user_id uuid primary key references auth.users(id) on delete cascade,
 invitation_id uuid not null unique references public.invitations(id) on delete cascade,
 status public.pilot_application_status not null default 'draft',
 revision bigint not null default 0 check(revision>=0),
 created_at timestamptz not null,
 updated_at timestamptz not null check(updated_at>=created_at),
 information_request text,
 check (
  (status='additional_information_required' and information_request is not null
   and char_length(information_request) between 1 and 1000 and information_request !~ '^[[:space:]]*$')
  or (status<>'additional_information_required' and information_request is null)
 )
);

create table public.pilot_application_events (
 user_id uuid not null references public.pilot_applications(user_id) on delete cascade,
 revision bigint not null check(revision>0),
 actor_id uuid not null,
 previous_status public.pilot_application_status not null,
 status public.pilot_application_status not null check(status<>'draft'),
 created_at timestamptz not null,
 primary key(user_id,revision)
);

alter table public.pilot_applications enable row level security;
alter table public.pilot_application_events enable row level security;
revoke all on public.pilot_applications,public.pilot_application_events from public,anon,authenticated,service_role;
grant select(status,information_request) on public.pilot_applications to authenticated;
create policy pilot_applications_read_own on public.pilot_applications for select to authenticated
 using(user_id=(select auth.uid()) and not exists(
  select 1 from public.memberships where user_id=(select auth.uid())
 ));

create or replace function public.redeem_invitation(
 p_invitation_id uuid, p_expected_version bigint, p_setup_authorization_id uuid,
 p_setup_digest text, p_subject uuid, p_email text, p_session_id uuid, p_origin text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 invitation public.invitations;
 authority public.invitation_setup_authorizations;
 redemption_time timestamptz;
begin
 if p_invitation_id is null or p_expected_version is null or p_expected_version<1
  or p_setup_authorization_id is null or p_subject is null or p_session_id is null
  or p_setup_digest is null or p_setup_digest collate "C" !~ '^[a-f0-9]{64}$'
  or p_email is null or octet_length(p_email) not between 1 and 254
  or p_origin is null or length(p_origin) not between 1 and 512
  then return jsonb_build_object('code','denied'); end if;

 -- Same lock order as renewal, setup creation and expiry cleanup.
 select * into invitation from public.invitations where id=p_invitation_id for update;
 if not found or invitation.version<>p_expected_version
  or invitation.status not in ('setup_verified','password_established','redeemed')
  then return jsonb_build_object('code','conflict'); end if;
 if invitation.auth_user_id is distinct from p_subject
  or invitation.verified_user_id is distinct from p_subject
  or invitation.setup_authorization_id is distinct from p_setup_authorization_id
  or invitation.recipient_email_key is distinct from translate(p_email collate "C",'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz')
  then return jsonb_build_object('code','denied'); end if;

 select * into authority from public.invitation_setup_authorizations
  where id=p_setup_authorization_id for update;
 if not found or authority.invitation_id is distinct from invitation.id
  or authority.invitation_version is distinct from invitation.version
  or authority.lookup_digest is distinct from p_setup_digest
  or authority.verified_user_id is distinct from p_subject
  or authority.session_id is distinct from p_session_id
  or authority.origin is distinct from p_origin
  or authority.expires_at<=clock_timestamp()
  then return jsonb_build_object('code','denied'); end if;
 if not exists(select 1 from auth.users u where u.id=p_subject
   and (u.banned_until is null or u.banned_until<=clock_timestamp())
   and u.is_anonymous is not true and u.email_confirmed_at is not null
   and translate(u.email collate "C",'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz')=invitation.recipient_email_key)
  or not exists(select 1 from auth.sessions s where s.id=p_session_id and s.user_id=p_subject
   and (s.not_after is null or s.not_after>clock_timestamp()))
  then return jsonb_build_object('code','denied'); end if;
 if invitation.password_established_at is null or invitation.verified_at is null
  then return jsonb_build_object('code','denied'); end if;

 -- Historical completion only: never grants current access or changes membership.
 -- Existing setup readers reject redeemed rows; cleanup preserves their snapshot.
 if invitation.status='redeemed' then
  if exists(select 1 from public.pilot_applications where user_id=p_subject and invitation_id=invitation.id)
   and not exists(select 1 from public.memberships where user_id=p_subject)
   then return jsonb_build_object('code','application_ready'); end if;
  return jsonb_build_object('code','already_redeemed');
 end if;
 if invitation.status<>'password_established'
  or exists(select 1 from public.memberships where user_id=p_subject)
  then return jsonb_build_object('code','denied'); end if;

 redemption_time:=greatest(clock_timestamp(),invitation.password_established_at,invitation.updated_at);
 insert into public.pilot_applications(user_id,invitation_id,created_at,updated_at)
 values(p_subject,invitation.id,redemption_time,redemption_time);
 update public.invitations set status='redeemed',redeemed_at=redemption_time,updated_at=redemption_time
  where id=invitation.id;
 return jsonb_build_object('code','application_ready');
 -- An existing application wins without being overwritten. This block's
 -- preceding writes roll back before returning a handled uniqueness failure.
exception when unique_violation then return jsonb_build_object('code','denied');
end;
$$;
comment on function public.redeem_invitation(uuid,bigint,uuid,text,uuid,text,uuid,text) is
 'Server-only atomic application draft creation and redemption. Historical completions never change current membership.';

-- Lock the Auth record while validating the email bound to the redeemed invitation.
-- Both application writers call this after locking the application.
create function public.lock_pilot_applicant(p_user_id uuid,p_invitation_id uuid)
returns boolean language sql security invoker set search_path='' as $$
 select exists(
  select 1 from auth.users u join public.invitations i on i.id=p_invitation_id
  where u.id=p_user_id and i.auth_user_id=u.id and i.status='redeemed'
   and u.is_anonymous is not true and u.email_confirmed_at is not null
   and (u.banned_until is null or u.banned_until<=clock_timestamp())
   and translate(u.email collate "C",'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz')=i.recipient_email_key
  for share of u
 );
$$;
revoke all on function public.lock_pilot_applicant(uuid,uuid) from public,anon,authenticated,service_role;

-- Registration calls this from its trusted submit boundary after validating and
-- saving the complete application. Browser users cannot submit a bare draft by RPC.
create function public.submit_pilot_application(p_user_id uuid,p_expected_revision bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 application public.pilot_applications;
 event_time timestamptz;
begin
 select * into application from public.pilot_applications where user_id=p_user_id for update;
 if not found or not public.lock_pilot_applicant(p_user_id,application.invitation_id)
  or exists(select 1 from public.memberships where user_id=p_user_id)
  then return jsonb_build_object('code','denied'); end if;
 if application.status='pending_verification' and p_expected_revision=application.revision-1
  then return jsonb_build_object('code','already_submitted'); end if;
 if p_expected_revision is distinct from application.revision
  or application.status not in ('draft','additional_information_required')
  then return jsonb_build_object('code','conflict'); end if;

 event_time:=greatest(clock_timestamp(),application.updated_at);
 update public.pilot_applications set status='pending_verification',revision=revision+1,
  information_request=null,updated_at=event_time where user_id=p_user_id;
 insert into public.pilot_application_events(user_id,revision,actor_id,previous_status,status,created_at)
 values(p_user_id,application.revision+1,p_user_id,application.status,'pending_verification',event_time);
 return jsonb_build_object('code','submitted');
end;
$$;
revoke all on function public.submit_pilot_application(uuid,bigint) from public,anon,authenticated,service_role;
grant execute on function public.submit_pilot_application(uuid,bigint) to service_role;

create function public.review_pilot_application(
 p_user_id uuid,p_expected_revision bigint,p_status public.pilot_application_status,p_information_request text default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 reviewer uuid:=(select auth.uid());
 application public.pilot_applications;
 request text:=btrim(p_information_request);
 event_time timestamptz;
 reviewer_session_deadline timestamptz;
begin
 perform 1 from public.memberships where user_id=reviewer and role='admin' and status='active' for share;
 if not found or reviewer=p_user_id then raise exception 'Application review unavailable' using errcode='42501'; end if;
 select s.not_after into reviewer_session_deadline from auth.sessions s join auth.users u on u.id=s.user_id
  where s.user_id=reviewer and s.id::text=(select auth.jwt()->>'session_id')
   and (s.not_after is null or s.not_after>clock_timestamp())
   and (u.banned_until is null or u.banned_until<=clock_timestamp())
   and u.is_anonymous is not true and u.email_confirmed_at is not null
  for share of s,u;
 if not found then raise exception 'Application review unavailable' using errcode='42501'; end if;
 if p_status is null or
  (p_status='additional_information_required' and (request is null or char_length(request) not between 1 and 1000 or request ~ '^[[:space:]]*$'))
  or (p_status<>'additional_information_required' and request is not null)
  then return jsonb_build_object('code','invalid'); end if;

 select * into application from public.pilot_applications where user_id=p_user_id for update;
 if not found then return jsonb_build_object('code','unavailable'); end if;
 if reviewer_session_deadline<=clock_timestamp()
  then raise exception 'Application review unavailable' using errcode='42501'; end if;
 if p_expected_revision=application.revision-1 and p_status=application.status
  and request is not distinct from application.information_request
  and exists(select 1 from public.pilot_application_events
    where user_id=p_user_id and revision=application.revision and actor_id=reviewer)
  then return jsonb_build_object('code','already_recorded'); end if;
 if p_expected_revision is distinct from application.revision or not (
  (application.status='pending_verification' and p_status='under_review')
  or (application.status='under_review' and p_status in ('additional_information_required','approved','declined'))
 ) then return jsonb_build_object('code','conflict'); end if;
 if not public.lock_pilot_applicant(p_user_id,application.invitation_id)
  or exists(select 1 from public.memberships where user_id=p_user_id)
  then return jsonb_build_object('code','unavailable'); end if;

 event_time:=greatest(clock_timestamp(),application.updated_at);
 if reviewer_session_deadline<=event_time
  then raise exception 'Application review unavailable' using errcode='42501'; end if;
 if p_status='approved' then
  insert into public.memberships(user_id,role,status,created_at) values(p_user_id,'member','active',event_time)
  on conflict(user_id) do nothing;
  if not found then return jsonb_build_object('code','conflict'); end if;
 end if;
 update public.pilot_applications set status=p_status,revision=revision+1,
  information_request=request,updated_at=event_time where user_id=p_user_id;
 insert into public.pilot_application_events(user_id,revision,actor_id,previous_status,status,created_at)
 values(p_user_id,application.revision+1,reviewer,application.status,p_status,event_time);
 return jsonb_build_object('code','recorded');
end;
$$;
revoke all on function public.review_pilot_application(uuid,bigint,public.pilot_application_status,text) from public,anon,authenticated,service_role;
grant execute on function public.review_pilot_application(uuid,bigint,public.pilot_application_status,text) to authenticated;

-- Retain historical activated pilots and count new invitees only after approval.
create or replace function public.admin_mvp_metrics()
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 -- Match the existing admin report boundary and fence role/status changes.
 perform 1 from public.memberships
  where user_id=(select auth.uid()) and role='admin' and status='active' for share;
 if not found then raise exception 'Metrics unavailable' using errcode='42501'; end if;
 -- One SELECT gives all aggregates one source snapshot. Existing source rows
 -- remain protected: no identity, text, route, recipient or message body is returned.
 with outcome_counts as (
  select request_id,count(*) filter(where flew_together) yes_count,count(*) filter(where not flew_together) no_count
  from public.flight_outcomes group by request_id
 ) select jsonb_build_object(
  'asOf',statement_timestamp(),
  'invitedPilots',(select count(distinct i.recipient_email_key) from public.invitations i where exists(
   select 1 from public.invitation_send_attempts a where a.invitation_id=i.id
    and coalesce(a.reconciled_outcome::text,a.outcome::text)='accepted')),
  'activatedPilots',(select count(distinct i.auth_user_id) from public.invitations i
   left join public.pilot_applications a on a.invitation_id=i.id
   where i.status='redeemed' and (a.user_id is null or a.status='approved')),
  'activeMembers',(select count(*) from public.memberships where status='active'),
  'completedProfiles',(select count(*) from public.profiles),
  'activeProfiles',(select count(*) from public.profiles p join public.memberships m on m.user_id=p.user_id where m.status='active'),
  'flightPosts',(select count(*) from public.flights),
  'interestRequests',(select count(*) from public.flight_requests),
  'currentAcceptedRequests',(select count(*) from public.flight_requests where status='accepted'),
  'recordedAcceptedRequests',(select count(*) from public.flight_requests r where r.status='accepted'
   or exists(select 1 from public.notifications n where n.request_id=r.id and n.event_type='request_accepted')
   or exists(select 1 from public.conversations c where c.flight_request_id=r.id)),
  'messages',(select count(*) from public.messages),
  'messagingConversations',(select count(distinct conversation_id) from public.messages),
  'outcomes','participant_reported',
  'outcomeResponses',(select count(*) from public.flight_outcomes),
  'confirmedConnections',(select count(*) from outcome_counts where yes_count>0),
  'oneParticipantConfirmed',(select count(*) from outcome_counts where yes_count=1),
  'bothParticipantsConfirmed',(select count(*) from outcome_counts where yes_count=2),
  'conflictingConnections',(select count(*) from outcome_counts where yes_count=1 and no_count=1)
 ) into result;
 return result;
end;$$;

commit;
