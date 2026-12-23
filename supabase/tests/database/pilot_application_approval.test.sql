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
 select public.review_pilot_application('00000000-0000-4000-8000-000000000269',revision,target,request)->>'code';
$$;
select ok(not has_function_privilege('anon','public.review_pilot_application(uuid,bigint,public.pilot_application_status,text)','execute'),'anonymous role cannot review');
select ok(not has_function_privilege('authenticated','public.submit_pilot_application(uuid,bigint)','execute'),'browser role cannot submit a bare draft');

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000269","role":"authenticated"}',true);
select is((select status::text from public.pilot_applications),'draft','owner can read only the applicant status projection');
select throws_ok('select user_id from public.pilot_applications','42501',null,'application identifiers are private');
select throws_ok('update public.pilot_applications set status=''approved''','42501',null,'applicants cannot change their status directly');
select throws_ok('select pg_temp.review(''approved'',0)','42501','Application review unavailable','applicants cannot grant themselves access');
select is((select count(*) from public.memberships),0::bigint,'draft cannot read membership as an admitted pilot');
select set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000270","role":"authenticated"}',true);
select is((select count(status) from public.pilot_applications),0::bigint,'ordinary member cannot read the application');
select throws_ok('select pg_temp.review(''under_review'',0)','42501','Application review unavailable','ordinary member cannot review');
reset role;

set local role service_role;
select is(public.submit_pilot_application('00000000-0000-4000-8000-000000000269',0)->>'code','submitted','trusted registration submits the draft');
select is(public.submit_pilot_application('00000000-0000-4000-8000-000000000269',0)->>'code','already_submitted','same revision retry is idempotent');
reset role;
select ok(not exists(select 1 from public.memberships where user_id='00000000-0000-4000-8000-000000000269'),'submission does not admit');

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
select is(pg_temp.review('additional_information_required',2,'Provide a correction.'),'recorded','administrator requests information');
select set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000269","role":"authenticated"}',true);
select is((select information_request from public.pilot_applications),'Provide a correction.','owner sees the current applicant-facing request');
reset role;

set local role service_role;
select is(public.submit_pilot_application('00000000-0000-4000-8000-000000000269',3)->>'code','submitted','corrected application returns to the queue');
reset role;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000268","role":"authenticated","session_id":"10000000-0000-4000-8000-000000000268"}',true);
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

set local role authenticated;
select is(pg_temp.review('approved',5),'recorded','active administrator explicitly approves');
select is(pg_temp.review('approved',5),'already_recorded','same reviewer can retry approval without another write');
select is((public.admin_mvp_metrics()->>'activatedPilots')::integer,(select value+1 from initial_activation_metric),'approval adds one activated pilot');
reset role;
select is((select role::text||':'||status::text from public.memberships where user_id='00000000-0000-4000-8000-000000000269'),'member:active','approval grants only active member access');
select is((select status::text||':'||revision from public.pilot_applications where user_id='00000000-0000-4000-8000-000000000269'),'approved:6','application advances atomically');
select is((select count(*) from public.pilot_application_events where user_id='00000000-0000-4000-8000-000000000269'),6::bigint,'one audit event is recorded per committed revision');
select ok((select actor_id='00000000-0000-4000-8000-000000000268' and created_at is not null
 from public.pilot_application_events where user_id='00000000-0000-4000-8000-000000000269' and revision=6),'approval audit preserves reviewer and timestamp');

select * from finish();
rollback;
