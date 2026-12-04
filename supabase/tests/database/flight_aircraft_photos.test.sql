begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

insert into auth.users(id,email) values
 ('24800000-0000-4000-8000-000000000001','photo-owner@example.invalid'),
 ('24800000-0000-4000-8000-000000000002','photo-invited@example.invalid'),
 ('24800000-0000-4000-8000-000000000003','photo-uninvited@example.invalid');
insert into public.memberships(user_id)
 select id from auth.users where id::text like '24800000-0000-4000-8000-%';
insert into public.profiles(user_id,display_name,home_airport,pilot_designation)
 values ('24800000-0000-4000-8000-000000000001','Photo owner','KPAO','licensed');
insert into public.flights(id,owner_id,departure_airport,destination_airport,departure_at,departure_timezone,aircraft_description,pilot_places,visibility)
 values ('24810000-0000-4000-8000-000000000001','24800000-0000-4000-8000-000000000001','KPAO','KSQL',now()+interval '2 days','UTC','C172',2,'NETWORK');

select has_table('public','flight_aircraft_photos','Flight photos are attached to published flights');
select ok(not has_function_privilege('authenticated','public.create_flight(text,text,timestamptz,text,text,integer,text,public.flight_visibility)','EXECUTE'),
 'Old creation API cannot bypass required photo');
select ok(not has_function_privilege('authenticated','public.edit_flight(uuid,timestamptz,text,text,timestamptz,text,text,integer,text)','EXECUTE'),
 'Old edit API cannot bypass required photo');

insert into public.profiles(user_id,display_name,home_airport,pilot_designation)
 values ('24800000-0000-4000-8000-000000000002','Photo recipient','KPAO','licensed');
insert into flight_private.aircraft_photo_uploads(id,owner_id,image,expires_at) values
 ('24820000-0000-4000-8000-000000000001','24800000-0000-4000-8000-000000000001',decode('524946460000000057454250','hex'),now()+interval '15 minutes'),
 ('24820000-0000-4000-8000-000000000002','24800000-0000-4000-8000-000000000002',decode('524946460000000057454250','hex'),now()+interval '15 minutes'),
 ('24820000-0000-4000-8000-000000000003','24800000-0000-4000-8000-000000000001',decode('524946460000000057454250','hex'),now()-interval '1 minute'),
 ('24820000-0000-4000-8000-000000000004','24800000-0000-4000-8000-000000000001',decode('524946460000000057454250','hex'),now()+interval '15 minutes');
create function pg_temp.publish(photo uuid) returns uuid language sql as $$
 select public.publish_flight_with_photo('KPAO','KSQL',now()+interval '2 days','UTC','C172',2,'','PRIVATE',photo,
  array['24800000-0000-4000-8000-000000000002']::uuid[])
$$;
create temporary table original_photo_flight as select id,updated_at,departure_at from public.flights
 where id='24810000-0000-4000-8000-000000000001';
grant select on original_photo_flight to authenticated;
create function pg_temp.edit(photo uuid) returns text language sql as $$
 select public.save_flight_with_photo(id,updated_at,'KPAO','KSQL',departure_at,'UTC','C172',2,'Photo edit',photo)->>'code'
 from original_photo_flight
$$;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"24800000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select throws_ok($$select public.stage_flight_aircraft_photo(auth.uid(),decode('524946460000000057454250','hex'))$$,
 '42501',null,'An ordinary client cannot bypass image processing');
select throws_ok($$select pg_temp.publish(null)$$,'22023','Aircraft photo upload required','Publish requires a photo');
select throws_ok($$select pg_temp.publish('24820000-0000-4000-8000-000000000002')$$,'22023','Aircraft photo upload required','Another owner’s upload cannot be claimed');
select throws_ok($$select pg_temp.publish('24820000-0000-4000-8000-000000000003')$$,'22023','Aircraft photo upload required','Expired upload cannot be claimed');
select is((select count(*)::integer from public.flights where owner_id=auth.uid()),1,'Rejected photos leave no partially published flights');
select throws_ok($$select pg_temp.edit(null)$$,'22023','Aircraft photo upload required','Legacy edits require a photo');
select is((select notes from public.flights where id='24810000-0000-4000-8000-000000000001'),null::text,'Rejected legacy edit does not save other fields');
select is(pg_temp.edit('24820000-0000-4000-8000-000000000004'),'updated','Adding an owned photo and editing a legacy flight commits together');
select is(pg_temp.edit('24820000-0000-4000-8000-000000000004'),'already_updated','An identical retry does not reconsume the photo');
select lives_ok($$select pg_temp.publish('24820000-0000-4000-8000-000000000001')$$,'Private flight publishes with its owned photo');
select throws_ok($$select pg_temp.publish('24820000-0000-4000-8000-000000000001')$$,'22023','Aircraft photo upload required','Attached upload cannot be reused on a second post');
select is((select count(*)::integer from public.flight_aircraft_photos),2,'The owner sees both attached images');

select set_config('request.jwt.claims','{"sub":"24800000-0000-4000-8000-000000000002","role":"authenticated"}',true);
select is((select count(*)::integer from public.flight_aircraft_photos),2,'A selected pilot sees the private photo and accessible network photo');
select set_config('request.jwt.claims','{"sub":"24800000-0000-4000-8000-000000000003","role":"authenticated"}',true);
select is((select count(*)::integer from public.flight_aircraft_photos),1,'An unrelated member only sees the network photo');
select set_config('request.jwt.claims','{"sub":"24800000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select lives_ok($$select public.change_flight_recipient((select id from public.flights where owner_id=auth.uid() and visibility='PRIVATE'),
 '24800000-0000-4000-8000-000000000002',false)$$,'Owner can revoke the private recipient');
select set_config('request.jwt.claims','{"sub":"24800000-0000-4000-8000-000000000002","role":"authenticated"}',true);
select is((select count(*)::integer from public.flight_aircraft_photos),1,'Removing access immediately hides the associated photo');
reset role;
set local role anon;
select throws_ok('select image from public.flight_aircraft_photos','42501',null,'Anonymous direct reads are denied');
reset role;
select is((select count(*)::integer from flight_private.aircraft_photo_uploads where owner_id='24800000-0000-4000-8000-000000000001'),
 1,'Only the expired staging row remains after confirmed saves');

select * from finish();
rollback;
