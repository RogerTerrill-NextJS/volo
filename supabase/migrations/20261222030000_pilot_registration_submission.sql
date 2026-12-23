begin;

alter table public.pilot_applications add column username text
 check (username is null or username collate "C" ~ '^[a-z0-9_]{3,24}$');
create unique index pilot_application_username_key on public.pilot_applications(username) where username is not null;

alter table public.pilot_application_submissions
 add column terms_version text,
 add column privacy_version text,
 add column acknowledged_at timestamptz,
 add constraint pilot_application_policy_acknowledgement check (
  num_nonnulls(terms_version,privacy_version,acknowledged_at) in (0,3)
 );

create function public.get_own_pilot_registration()
returns jsonb language sql security definer set search_path='' as $$
 select jsonb_build_object('email',i.recipient_email,'revision',a.revision,'username',a.username,'details',s.details)
 from public.pilot_applications a
 join public.invitations i on i.id=a.invitation_id and i.status='redeemed' and i.auth_user_id=a.user_id
 join auth.users u on u.id=a.user_id
 join auth.sessions session on session.user_id=u.id and session.id::text=(select auth.jwt()->>'session_id')
 left join lateral (
  select submission.details from public.pilot_application_submissions submission
  where submission.user_id=a.user_id order by submission.revision desc limit 1
 ) s on true
 where a.user_id=(select auth.uid())
  and a.status in ('draft','additional_information_required')
  and (session.not_after is null or session.not_after>clock_timestamp())
  and (u.banned_until is null or u.banned_until<=clock_timestamp())
  and u.is_anonymous is not true and u.email_confirmed_at is not null
  and translate(u.email collate "C",'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz')=i.recipient_email_key
  and not exists(select 1 from public.memberships where user_id=a.user_id);
$$;

create function public.submit_pilot_registration(
 p_subject uuid,p_session_id uuid,p_expected_revision bigint,p_username text,
 p_details jsonb,p_terms_version text,p_privacy_version text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 result jsonb;
 session_deadline timestamptz;
 conflict_constraint text;
begin
 if p_username is null or p_username collate "C" !~ '^[a-z0-9_]{3,24}$'
  or p_terms_version is null or p_terms_version collate "C" !~ '^[A-Za-z0-9._-]{1,64}$'
  or p_privacy_version is null or p_privacy_version collate "C" !~ '^[A-Za-z0-9._-]{1,64}$'
  then return jsonb_build_object('code','invalid'); end if;

 select s.not_after into session_deadline from auth.sessions s where s.id=p_session_id and s.user_id=p_subject
  and (s.not_after is null or s.not_after>clock_timestamp()) for share;
 if not found then return jsonb_build_object('code','denied'); end if;

 -- The review-queue operation locks the application, rechecks the invitation's
 -- exact Auth email, and records the submission and status in this transaction.
 result:=public.submit_pilot_application_details(p_subject,p_expected_revision,p_details);
 if session_deadline<=clock_timestamp() then
  raise exception 'Registration session expired' using errcode='42501';
 end if;
 if result->>'code'='submitted' then
  update public.pilot_applications set username=p_username where user_id=p_subject;
  update public.pilot_application_submissions s
   set terms_version=p_terms_version,privacy_version=p_privacy_version,acknowledged_at=e.created_at
   from public.pilot_application_events e
   where s.user_id=p_subject and s.revision=p_expected_revision+1
   and e.user_id=s.user_id and e.revision=s.revision;
 elsif result->>'code'='already_submitted' and not exists(
  select 1 from public.pilot_application_submissions s join public.pilot_applications a on a.user_id=s.user_id
  where s.user_id=p_subject and s.revision=p_expected_revision+1 and a.username=p_username
   and s.terms_version=p_terms_version and s.privacy_version=p_privacy_version and s.acknowledged_at is not null
 ) then
  return jsonb_build_object('code','conflict');
 end if;
 return result;
exception when unique_violation then
 get stacked diagnostics conflict_constraint=constraint_name;
 if conflict_constraint='pilot_application_username_key' then
  return jsonb_build_object('code','username_taken');
 end if;
 raise;
end;
$$;

revoke all on function public.get_own_pilot_registration(),
 public.submit_pilot_registration(uuid,uuid,bigint,text,jsonb,text,text)
 from public,anon,authenticated,service_role;
grant execute on function public.get_own_pilot_registration() to authenticated;
grant execute on function public.submit_pilot_registration(uuid,uuid,bigint,text,jsonb,text,text) to service_role;

commit;
