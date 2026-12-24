begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();

insert into auth.users(id,email,email_confirmed_at) values
 ('00000000-0000-4000-8000-000000000268','reviewer@example.invalid',now()),
 ('00000000-0000-4000-8000-000000000269','pending@example.invalid',now()),
 ('00000000-0000-4000-8000-000000000270','ordinary@example.invalid',now());
insert into public.memberships(user_id,role) values
 ('00000000-0000-4000-8000-000000000268','admin'),
 ('00000000-0000-4000-8000-000000000270','member');
insert into auth.sessions(id,user_id) values
 ('10000000-0000-4000-8000-000000000268','00000000-0000-4000-8000-000000000268'),
 ('10000000-0000-4000-8000-000000000269','00000000-0000-4000-8000-000000000269');
insert into public.invitations(id,recipient_email,auth_user_id,invited_by_user_id,status)
 values ('20000000-0000-4000-8000-000000000269','pending@example.invalid',
 '00000000-0000-4000-8000-000000000269','00000000-0000-4000-8000-000000000268','issued');
insert into public.invitation_send_attempts(invitation_id,invitation_version,requested_by_user_id,kind,outcome,completed_at)
 values ('20000000-0000-4000-8000-000000000269',1,'00000000-0000-4000-8000-000000000268','initial','accepted',now());
select is(public.record_verified_invitation_setup(
 '00000000-0000-4000-8000-000000000269','pending@example.invalid','10000000-0000-4000-8000-000000000269',
 'https://approval.example.invalid',repeat('b',64),'20000000-0000-4000-8000-000000000269',1,null,null,'invite')->>'code',
 'recorded','fixture verifies invitation');
update public.invitations set status='password_established',password_established_at=clock_timestamp(),updated_at=clock_timestamp()
 where id='20000000-0000-4000-8000-000000000269';
select is(public.redeem_invitation('20000000-0000-4000-8000-000000000269',1,
 (select setup_authorization_id from public.invitations where id='20000000-0000-4000-8000-000000000269'),
 repeat('b',64),'00000000-0000-4000-8000-000000000269','pending@example.invalid',
 '10000000-0000-4000-8000-000000000269','https://approval.example.invalid')->>'code',
 'application_ready','redemption creates an application');

create function pg_temp.review(target public.pilot_application_status,revision bigint,request text default null)
returns text language sql as $$
 select public.admin_record_pilot_review('00000000-0000-4000-8000-000000000269',revision,target,request,null,
 case when target='approved' then 'FAA Airmen Inquiry' end,
 case when target='approved' then current_date end,
 case when target='approved' then 'matched' end)->>'code';
$$;
create function pg_temp.pilot_details() returns jsonb language sql as $$
 select '{"firstName":"Avery","lastName":"Aviator","certificate":"Private Pilot","certificateNumber":"FICTIONAL-269","ratings":["Instrument Rating"],"homeAirport":"KPAO"}'::jsonb;
$$;
create function pg_temp.registration(revision bigint,details jsonb,terms text default 'terms-v1')
returns text language sql as $$
 select public.submit_pilot_registration('00000000-0000-4000-8000-000000000269',
 '10000000-0000-4000-8000-000000000269',revision,'aviator_269',details,terms,'privacy-v1')->>'code';
$$;
select ok(not has_function_privilege('authenticated','public.submit_pilot_registration(uuid,uuid,bigint,text,jsonb,text,text)','execute'),'applicants cannot forge acknowledgments through the database API');
select ok(not has_function_privilege('anon','public.get_own_pilot_registration()','execute'),'only authenticated applicants can read registration details');
select ok(not has_function_privilege('anon','public.review_pilot_application(uuid,bigint,public.pilot_application_status,text)','execute'),'anonymous role cannot review');
select ok(not has_function_privilege('authenticated','public.review_pilot_application(uuid,bigint,public.pilot_application_status,text)','execute'),'reviewers cannot bypass the verification gate');
select ok(not has_function_privilege('authenticated','public.submit_pilot_application(uuid,bigint)','execute'),'browser role cannot submit a bare draft');

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000269","role":"authenticated"}',true);
select is((select status::text from public.pilot_applications),'draft','owner can read only the applicant status projection');
select is(public.get_own_pilot_registration(),null::jsonb,'draft data requires a live session claim');
select set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000269","role":"authenticated","session_id":"10000000-0000-4000-8000-000000000269"}',true);
select is(public.get_own_pilot_registration()->>'email','pending@example.invalid','draft form uses the verified invitation email');
select throws_ok('select user_id from public.pilot_applications','42501',null,'application identifiers are private');
select throws_ok('update public.pilot_applications set status=''approved''','42501',null,'applicants cannot change their status directly');
select throws_ok('select pg_temp.review(''approved'',0)','42501','Application review unavailable','applicants cannot grant themselves access');
select throws_ok('select public.admin_list_pilot_applications(''pending_verification'')','42501','Application review unavailable','applicants cannot list review records');
select throws_ok('select * from public.pilot_application_submissions','42501',null,'applicants cannot read private submission records by table API');
select is((select count(*) from public.memberships),0::bigint,'draft cannot read membership as an admitted pilot');
select set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000270","role":"authenticated"}',true);
select is((select count(status) from public.pilot_applications),0::bigint,'ordinary member cannot read the application');
select throws_ok('select pg_temp.review(''under_review'',0)','42501','Application review unavailable','ordinary member cannot review');
select throws_ok('select public.admin_get_pilot_application(''00000000-0000-4000-8000-000000000269'')','42501','Application review unavailable','ordinary member cannot open the review record');
reset role;

savepoint reserved_username;
insert into public.invitations(id,recipient_email,auth_user_id,invited_by_user_id,status)
 values ('20000000-0000-4000-8000-000000000270','ordinary@example.invalid',
 '00000000-0000-4000-8000-000000000270','00000000-0000-4000-8000-000000000268','issued');
insert into public.pilot_applications(user_id,invitation_id,created_at,updated_at,username)
 values ('00000000-0000-4000-8000-000000000270','20000000-0000-4000-8000-000000000270',now(),now(),'aviator_269');
set local role service_role;
select is(pg_temp.registration(0,pg_temp.pilot_details()),'username_taken','username collisions have a specific result');
reset role;
select is((select revision from public.pilot_applications where user_id='00000000-0000-4000-8000-000000000269'),0::bigint,'username collision rolls back the queue transition');
select ok(not exists(select 1 from public.pilot_application_submissions where user_id='00000000-0000-4000-8000-000000000269'),'username collision rolls back the submission record');
rollback to reserved_username;

set local role service_role;
select is(public.submit_pilot_registration('00000000-0000-4000-8000-000000000269',
 '10000000-0000-4000-8000-000000000268',0,'aviator_269',pg_temp.pilot_details(),'terms-v1','privacy-v1')->>'code',
 'denied','submission requires the applicant’s own live session');
select is(pg_temp.registration(0,pg_temp.pilot_details()),'submitted','trusted registration submits the draft with details');
select is(pg_temp.registration(0,pg_temp.pilot_details()),'already_submitted','same revision retry is idempotent');
select is(pg_temp.registration(0,pg_temp.pilot_details(),'terms-v2'),'conflict','retry cannot overwrite existing policy acknowledgment');
reset role;
select ok(not exists(select 1 from public.memberships where user_id='00000000-0000-4000-8000-000000000269'),'submission does not admit');
select ok(exists(select 1 from public.pilot_application_submissions
 where user_id='00000000-0000-4000-8000-000000000269' and revision=1
 and terms_version='terms-v1' and privacy_version='privacy-v1' and acknowledged_at is not null),
 'both policy versions and the acknowledgment time are stored with the submission');

create temporary table initial_activation_metric as
 select count(distinct auth_user_id)::integer as value from public.invitations
 where status='redeemed' and auth_user_id<>'00000000-0000-4000-8000-000000000269';
grant select on initial_activation_metric to authenticated;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000268","role":"authenticated","session_id":"10000000-0000-4000-8000-000000000268"}',true);
select is((public.admin_mvp_metrics()->>'activatedPilots')::integer,(select value from initial_activation_metric),'pending application is excluded from the activation metric');
select is(pg_temp.review('approved',1),'conflict','approval requires review to start');
select is(pg_temp.review('under_review',1),'recorded','active admin starts review');
select is(pg_temp.review('additional_information_required',1,'Provide a correction.'),'conflict','stale revision cannot overwrite review');
select is(pg_temp.review('additional_information_required',2,'   '),'invalid','information requests require applicant-facing text');
select is(public.admin_record_pilot_review('00000000-0000-4000-8000-000000000269',2,'additional_information_required',
 'Provide a correction.','Read the prior submission.','FAA Airmen Inquiry',current_date,'inconclusive')->>'code','recorded','administrator records an information request and private review outcome');
select set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000269","role":"authenticated"}',true);
select is((select information_request from public.pilot_applications),'Provide a correction.','owner sees the current applicant-facing request');
select set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000269","role":"authenticated","session_id":"10000000-0000-4000-8000-000000000269"}',true);
select is(public.get_own_pilot_registration()#>>'{details,certificateNumber}','FICTIONAL-269','correction form sees prior details');
select ok(not (public.get_own_pilot_registration()::text like '%Read the prior submission.%'),'correction form excludes private reviewer notes');
select throws_ok('select internal_note from public.pilot_application_events','42501',null,'owner cannot read internal review notes');
reset role;

set local role service_role;
select is(public.submit_pilot_application_details('00000000-0000-4000-8000-000000000269',3,pg_temp.pilot_details()||'{"extra":"unrequested"}')->>'code','invalid','submission refuses fields outside the pilot review projection');
select is(pg_temp.registration(3,pg_temp.pilot_details(),'terms-v2'),'submitted','corrected submission saves review details and returns to the queue');
select is(pg_temp.registration(3,pg_temp.pilot_details(),'terms-v2'),'already_submitted','identical details retry is idempotent');
select is(public.submit_pilot_application_details('00000000-0000-4000-8000-000000000269',3,pg_temp.pilot_details()||'{"homeAirport":"KSFO"}')->>'code','conflict','retry cannot overwrite a committed submission');
reset role;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000268","role":"authenticated","session_id":"10000000-0000-4000-8000-000000000268"}',true);
select ok(public.admin_list_pilot_applications('pending_verification')::text like '%pending@example.invalid%'
 and public.admin_list_pilot_applications('pending_verification')::text not like '%FICTIONAL-269%','review queue includes the invited pilot without certificate details');
select is(public.admin_get_pilot_application('00000000-0000-4000-8000-000000000269')#>>'{details,certificateNumber}',
 'FICTIONAL-269','review detail includes submitted credentials');
select ok(public.admin_get_pilot_application('00000000-0000-4000-8000-000000000269')::text like '%Read the prior submission.%','authorized reviewer sees the private audit note');
select is(pg_temp.review('under_review',4),'recorded','corrected application can be reviewed');
reset role;

savepoint decline;
set local role authenticated;
select is(pg_temp.review('declined',5),'recorded','admin can decline the application');
select is(pg_temp.review('approved',6),'conflict','decline is terminal');
reset role;
select ok(not exists(select 1 from public.memberships where user_id='00000000-0000-4000-8000-000000000269'),'decline does not admit');
rollback to decline;

savepoint disabled_target;
insert into public.memberships(user_id,status,disabled_at,disabled_reason)
 values ('00000000-0000-4000-8000-000000000269','disabled',now(),'Fixture suspension');
set local role authenticated;
select is(pg_temp.review('approved',5),'unavailable','approval cannot overwrite an existing disabled membership');
reset role;
rollback to disabled_target;

savepoint changed_email;
update auth.users set email='changed@example.invalid' where id='00000000-0000-4000-8000-000000000269';
set local role authenticated;
select is(pg_temp.review('approved',5),'unavailable','approval rechecks the invitation email binding');
reset role;
rollback to changed_email;

savepoint disabled_reviewer;
update public.memberships set status='disabled',disabled_at=now(),disabled_reason='Fixture suspension'
 where user_id='00000000-0000-4000-8000-000000000268';
set local role authenticated;
select throws_ok('select pg_temp.review(''approved'',5)','42501','Application review unavailable','disabled admin cannot approve');
reset role;
rollback to disabled_reviewer;

savepoint expired_reviewer;
update auth.sessions set not_after=clock_timestamp()-interval '1 minute'
 where id='10000000-0000-4000-8000-000000000268';
set local role authenticated;
select throws_ok('select pg_temp.review(''approved'',5)','42501','Application review unavailable','expired admin session cannot approve');
reset role;
rollback to expired_reviewer;

savepoint missing_details;
delete from public.pilot_application_submissions where user_id='00000000-0000-4000-8000-000000000269' and revision=4;
set local role authenticated;
select is(pg_temp.review('approved',5),'missing_details','a verification match cannot approve an incomplete latest submission');
reset role;
rollback to missing_details;

set local role authenticated;
select is(public.admin_record_pilot_review('00000000-0000-4000-8000-000000000269',5,'approved')->>'code','invalid','dashboard approval requires a recorded credential match');
select is(public.admin_record_pilot_review('00000000-0000-4000-8000-000000000269',5,'approved',null,
 'Manual check complete.','FAA Airmen Inquiry',current_date,'matched')->>'code','recorded','active administrator explicitly approves with verification');
select is(public.admin_record_pilot_review('00000000-0000-4000-8000-000000000269',5,'approved',null,
 'Manual check complete.','FAA Airmen Inquiry',current_date,'matched')->>'code','already_recorded','same reviewer can retry approval without another write');
select is(public.admin_record_pilot_review('00000000-0000-4000-8000-000000000269',5,'approved',null,
 'Different note.','FAA Airmen Inquiry',current_date,'matched')->>'code','conflict','a stale retry cannot replace the private audit note');
select is((public.admin_mvp_metrics()->>'activatedPilots')::integer,(select value+1 from initial_activation_metric),'approval adds one activated pilot');
reset role;
select is((select role::text||':'||status::text from public.memberships where user_id='00000000-0000-4000-8000-000000000269'),'member:active','approval grants only active member access');
select is((select status::text||':'||revision from public.pilot_applications where user_id='00000000-0000-4000-8000-000000000269'),'approved:6','application advances atomically');
select is((select count(*) from public.pilot_application_events where user_id='00000000-0000-4000-8000-000000000269'),6::bigint,'one audit event is recorded per committed revision');
select ok((select actor_id='00000000-0000-4000-8000-000000000268' and created_at is not null
 from public.pilot_application_events where user_id='00000000-0000-4000-8000-000000000269' and revision=6),'approval audit preserves reviewer and timestamp');

select * from finish();
rollback;
