begin;

-- Save the reviewable submission with the transition that made it current.
create table public.pilot_application_submissions (
 user_id uuid not null,
 revision bigint not null,
 details jsonb not null,
 primary key(user_id,revision),
 foreign key(user_id,revision) references public.pilot_application_events(user_id,revision) on delete cascade
);
alter table public.pilot_application_submissions enable row level security;
revoke all on public.pilot_application_submissions from public,anon,authenticated,service_role;

alter table public.pilot_application_events
 add column internal_note text,
 add column verification_reference text,
 add column verification_date date,
 add column verification_outcome text;

-- Invoked by the trusted registration submit handler once it has verified the
-- applicant and validated the complete form. The verified invitation owns email.
create function public.submit_pilot_application_details(p_user_id uuid,p_expected_revision bigint,p_details jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 if p_details is null or jsonb_typeof(p_details)<>'object' or
  not (p_details ?& array['firstName','lastName','certificate','certificateNumber','ratings','homeAirport']) or
  p_details-array['firstName','middleName','lastName','certificate','certificateNumber','ratings','homeAirport']<>'{}'
  then return jsonb_build_object('code','invalid'); end if;
 if exists(select 1 from jsonb_each(p_details-'ratings') f where jsonb_typeof(f.value)<>'string'
   or char_length(f.value#>>'{}')>120 or (f.key<>'middleName' and f.value#>>'{}' ~ '^[[:space:]]*$'))
  or jsonb_typeof(p_details->'ratings') <> 'array'
  then return jsonb_build_object('code','invalid'); end if;
 if jsonb_array_length(p_details->'ratings')>20 or exists(
  select 1 from jsonb_array_elements(p_details->'ratings') r(value)
  where jsonb_typeof(r.value)<>'string' or char_length(r.value#>>'{}')>120 or r.value#>>'{}' ~ '^[[:space:]]*$'
 ) then return jsonb_build_object('code','invalid'); end if;

 result:=public.submit_pilot_application(p_user_id,p_expected_revision);
 if result->>'code'='submitted' then
  insert into public.pilot_application_submissions(user_id,revision,details)
  values(p_user_id,p_expected_revision+1,p_details);
 elsif result->>'code'='already_submitted' and not exists(
  select 1 from public.pilot_application_submissions
  where user_id=p_user_id and revision=p_expected_revision+1 and details=p_details
 ) then
  return jsonb_build_object('code','conflict');
 end if;
 return result;
end;
$$;

create function public.require_pilot_application_reviewer()
returns uuid language plpgsql security invoker set search_path='' as $$
declare reviewer uuid:=(select auth.uid());
begin
 perform 1 from public.memberships m where m.user_id=reviewer and m.role='admin' and m.status='active' for share;
 if not found then raise exception 'Application review unavailable' using errcode='42501'; end if;
 perform 1 from auth.sessions s join auth.users u on u.id=s.user_id
  where s.user_id=reviewer and s.id::text=(select auth.jwt()->>'session_id')
    and (s.not_after is null or s.not_after>clock_timestamp())
    and (u.banned_until is null or u.banned_until<=clock_timestamp())
    and u.is_anonymous is not true and u.email_confirmed_at is not null
  for share of s,u;
 if not found then raise exception 'Application review unavailable' using errcode='42501'; end if;
 return reviewer;
end;
$$;

create function public.admin_list_pilot_applications(p_status public.pilot_application_status,p_after_user_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform public.require_pilot_application_reviewer();
 return (select coalesce(jsonb_agg(to_jsonb(r) order by r."userId"),'[]') from (
  select a.user_id "userId",i.recipient_email email,a.status,
   (select e.created_at from public.pilot_application_events e
    where e.user_id=a.user_id and e.status='pending_verification' order by e.revision desc limit 1) "submittedAt"
  from public.pilot_applications a join public.invitations i on i.id=a.invitation_id
  where a.status=p_status and a.status<>'draft' and (p_after_user_id is null or a.user_id>p_after_user_id)
  order by a.user_id limit 31
 ) r);
end;
$$;

create function public.admin_get_pilot_application(p_user_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform public.require_pilot_application_reviewer();
 return (select jsonb_build_object(
   'userId',a.user_id,'email',i.recipient_email,'status',a.status,'revision',a.revision,
   'informationRequest',a.information_request,'details',s.details,'submittedAt',submission.created_at,
   'history',(select coalesce(jsonb_agg(to_jsonb(h) order by h.revision desc),'[]') from (
    select e.revision,e.actor_id "actorId",e.status,e.created_at "createdAt",e.internal_note "internalNote",
     e.verification_reference "verificationReference",e.verification_date "verificationDate",e.verification_outcome "verificationOutcome"
    from public.pilot_application_events e where e.user_id=a.user_id order by e.revision desc limit 50
   ) h)
  ) from public.pilot_applications a join public.invitations i on i.id=a.invitation_id
  join lateral (select revision,created_at from public.pilot_application_events e
    where e.user_id=a.user_id and e.status='pending_verification' order by e.revision desc limit 1) submission on true
  left join public.pilot_application_submissions s on s.user_id=a.user_id and s.revision=submission.revision
  where a.user_id=p_user_id and a.status<>'draft');
end;
$$;

create function public.admin_record_pilot_review(
 p_user_id uuid,p_expected_revision bigint,p_status public.pilot_application_status,
 p_information_request text default null,p_internal_note text default null,
 p_verification_reference text default null,p_verification_date date default null,p_verification_outcome text default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 result jsonb;
 note text:=nullif(btrim(p_internal_note),'');
 reference text:=nullif(btrim(p_verification_reference),'');
begin
 perform public.require_pilot_application_reviewer();
 if char_length(note)>2000 or char_length(reference)>300 or reference ~ '^[[:space:]]*$'
  or (p_verification_date is not null and (not isfinite(p_verification_date) or p_verification_date>current_date))
  or (p_verification_outcome is not null and p_verification_outcome not in ('matched','inconclusive','mismatch'))
  or (num_nonnulls(reference,p_verification_date,p_verification_outcome) not in (0,3))
  or (p_status='approved' and (p_verification_outcome is distinct from 'matched' or reference is null or p_verification_date is null))
  then return jsonb_build_object('code','invalid'); end if;

 if p_status='approved' and not exists (
  select 1 from public.pilot_application_submissions s
  where s.user_id=p_user_id and s.revision=(
   select e.revision from public.pilot_application_events e
   where e.user_id=p_user_id and e.status='pending_verification' order by e.revision desc limit 1
  )
 ) then return jsonb_build_object('code','missing_details'); end if;

 -- Existing gate locks the revision and records the decision with its membership effect.
 result:=public.review_pilot_application(p_user_id,p_expected_revision,p_status,p_information_request);
 if result->>'code'='recorded' then
  update public.pilot_application_events set internal_note=note,verification_reference=reference,
   verification_date=p_verification_date,verification_outcome=p_verification_outcome
   where user_id=p_user_id and revision=p_expected_revision+1;
 elsif result->>'code'='already_recorded' and not exists(
  select 1 from public.pilot_application_events
  where user_id=p_user_id and revision=p_expected_revision+1
   and internal_note is not distinct from note and verification_reference is not distinct from reference
   and verification_date is not distinct from p_verification_date and verification_outcome is not distinct from p_verification_outcome
 ) then
  return jsonb_build_object('code','conflict');
 end if;
 return result;
end;
$$;

revoke all on function public.submit_pilot_application_details(uuid,bigint,jsonb),
 public.require_pilot_application_reviewer(),
 public.admin_list_pilot_applications(public.pilot_application_status,uuid),
 public.admin_get_pilot_application(uuid),
 public.admin_record_pilot_review(uuid,bigint,public.pilot_application_status,text,text,text,date,text)
 from public,anon,authenticated,service_role;
-- Only the checked submission and review entry points remain callable through
-- PostgREST. Their definer owner still executes the original lifecycle gates.
revoke execute on function public.review_pilot_application(uuid,bigint,public.pilot_application_status,text) from authenticated;
revoke execute on function public.submit_pilot_application(uuid,bigint) from service_role;
grant execute on function public.submit_pilot_application_details(uuid,bigint,jsonb) to service_role;
grant execute on function public.admin_list_pilot_applications(public.pilot_application_status,uuid),
 public.admin_get_pilot_application(uuid),
 public.admin_record_pilot_review(uuid,bigint,public.pilot_application_status,text,text,text,date,text) to authenticated;
commit;
