import assert from 'node:assert/strict';
import {createClient} from '@supabase/supabase-js';
import {signInSession} from './real-auth-session.mjs';
import {validateLocalApiUrl} from './local-auth-stack.mjs';
import {verifyRecipientSelection} from './recipient-cases.mjs';
import {verifyUpcomingFlightFeed} from './flight-feed-cases.mjs';

export async function verifyFlightCreation({stack,app,scenario,feedOnly=false}){
  validateLocalApiUrl(stack.apiUrl,Number(new URL(stack.apiUrl).port));
  const localFetch=(input,init)=>{const url=new URL(typeof input==='string'||input instanceof URL?input:input.url);assert.equal(url.origin,stack.apiUrl);return fetch(input,{...init,redirect:'error',signal:init?.signal??AbortSignal.timeout(10000)});};
  const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},global:{fetch:localFetch}};
  const admin=createClient(stack.apiUrl,stack.serverSecret,options),accounts={},sessions={},clients={};
  const checked=async query=>{const result=await query.retry(false);assert.equal(result.error,null,'Owned creation fixture database operation');return result.data;};
  const rows=()=>checked(admin.from('flights').select('id,owner_id,status,visibility,notes,departure_at').in('owner_id',Object.values(accounts).map(a=>a.id)).order('id'));
  const calls=async()=>{const r=await app.request('/api/flight-create-control');assert.equal(r.status,200);return (await r.json()).calls;};
  const mode=async value=>{assert.equal((await app.request('/api/flight-create-control',{method:'POST',body:value})).status,200);};
  const date=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
  const fields={departure_airport:' kpao ',destination_airport:'KPAO',departure_local_date:date,departure_local_time:'12:00',departure_timezone:'UTC',aircraft_description:' Owned C172 ',pilot_places:'2',visibility:'NETWORK'};
  async function invoke(label,overrides={},settings={}){
    const response=await app.createFlight({...fields,...overrides},{session:sessions[label],...settings});
    for(const header of ['cache-control','cdn-cache-control','netlify-cdn-cache-control'])assert.match(response.headers.get(header)??'',/no-store/,`Creation response stays private (${label??'anonymous'}, ${header}, HTTP ${response.status})`);
    const text=(await response.text()).replaceAll('&quot;','"');stack.assertNoCredentialLeaks(text);
    for(const session of Object.values(sessions))session.assertNoCredentialLeaks(text);
    for(const account of Object.values(accounts))assert.ok(!text.includes(account.email),'Action never serializes private account email');
    return {response,text};
  }
  async function deny(label,code,overrides={},settings={}){
    const before=await rows(),beforeCalls=await calls();const result=await invoke(label,overrides,settings);
    if(result.response.status===500&&settings.origin){assert.match(app.diagnostics(),/Invalid Server Actions request/);}
    else assert.ok(result.text.includes('"code":"'+code+'"'),'Guarded creation returns '+code);
    assert.deepEqual(await rows(),before,'Denied action creates no flight');assert.equal(await calls(),beforeCalls,'Denied action never calls creation RPC');
  }
  try{
    for(const [label,role,status,profile] of [['member','member','active',true],['admin','admin','active',true],['disabled','member','disabled',true],['absent',null,'active',false],['noProfile','member','active',false],['adminNoProfile','admin','active',false]]){
      accounts[label]=await stack.createAccount({label:'create-'+label.toLowerCase(),role,status});
      if(profile)await checked(admin.from('profiles').insert({user_id:accounts[label].id,display_name:'Owned Create Pilot',home_airport:'KPAO',pilot_designation:'licensed'}));
      sessions[label]=await signInSession(stack,accounts[label]);
      clients[label]=createClient(stack.apiUrl,stack.publicKey,options);
      const signin=await clients[label].auth.signInWithPassword({email:accounts[label].email,password:accounts[label].password});assert.equal(signin.error,null);
    }
    if(!feedOnly){
    await scenario('flight_create_native_and_fetched_owner_derived',async()=>{
      for(const [label,transport,visibility] of [['member','native','NETWORK'],['member','fetched','PRIVATE'],['admin','fetched','NETWORK']]){
        const before=await rows(),beforeCalls=await calls();const {text,response}=await invoke(label,{visibility},{transport,withPhoto:true});
        assert.equal(response.status,200);assert.ok(text.includes('"code":"created"'),'Successful action confirms creation');
        const flightId=text.match(/"flightId":"([a-f0-9-]{36})"/)?.[1];assert.ok(flightId,'Action returns only confirmed flight UUID');
        const after=await rows();assert.equal(after.length,before.length+1);assert.equal(await calls(),beforeCalls+1);
        const row=after.find(r=>r.id===flightId);assert.ok(row);assert.equal(row.owner_id,accounts[label].id);assert.equal(row.status,'open');assert.equal(row.visibility,visibility);assert.equal(row.notes,null);
      }
    });
    await scenario('flight_create_current_access_profile_and_origin_guards',async()=>{
      await deny(null,'unauthenticated');await deny(null,'unauthenticated',{}, {transport:'native'});
      for(const label of ['disabled','absent'])await deny(label,'forbidden');
      for(const label of ['noProfile','adminNoProfile'])await deny(label,'profile_required');
      for(const origin of [null,'https://foreign.example.invalid'])await deny('member','forbidden',{}, {origin});
    });
    await scenario('flight_create_input_bounds_protected_fields_and_past_time',async()=>{
      for(const field of ['owner_id','id','status','created_at','departure_at','recipients','role'])await deny('member','invalid_input',{[field]:'private-canary'});
      await deny('member','invalid_input',{departure_local_date:'2000-01-01'});
      await deny('member','invalid_input',{pilot_places:'0'});
      await deny('member','invalid_input');
      await deny('member','too_large',{notes:'N'.repeat(17000)});
    });
    const args={p_photo_upload_id:null,p_departure_airport:'KPAO',p_destination_airport:'KPAO',p_departure_at:new Date(Date.now()+86400000).toISOString(),p_departure_timezone:'UTC',p_aircraft_description:'C172',p_pilot_places:1,p_notes:'',p_visibility:'PRIVATE'};
    await scenario('flight_create_direct_rpc_keeps_database_eligibility',async()=>{
      const before=await rows();
      for(const label of ['disabled','absent','noProfile','adminNoProfile']){const result=await clients[label].rpc('publish_flight_with_photo',args).retry(false);assert.equal(result.error?.code,'42501','Direct RPC cannot bypass eligibility');}
      const spoof=await clients.member.rpc('publish_flight_with_photo',{...args,p_owner_id:accounts.admin.id}).retry(false);assert.equal(spoof.error?.code,'PGRST202','RPC accepts no caller-selected owner');
      const anonymous=await createClient(stack.apiUrl,stack.publicKey,options).rpc('publish_flight_with_photo',args).retry(false);assert.equal(anonymous.error?.code,'42501');
      assert.deepEqual(await rows(),before);
      const result=await clients.member.rpc('publish_flight_with_photo',{...args,p_photo_upload_id:await app.uploadFlightPhoto(sessions.member)}).retry(false);assert.equal(result.error,null);assert.match(result.data,/^[0-9a-f-]{36}$/);
      assert.equal((await rows()).find(r=>r.id===result.data)?.owner_id,accounts.member.id);
      const retained=sessions.member.cookieHeader();await stack.setMembership(accounts.member.id,{role:'member',status:'disabled'});
      const denied=await clients.member.rpc('publish_flight_with_photo',args).retry(false);assert.equal(denied.error?.code,'42501');assert.equal(sessions.member.cookieHeader(),retained);
      await stack.setMembership(accounts.member.id,{role:'member',status:'active'});
    });
    await scenario('flight_create_database_rechecks_after_server_prechecks',async()=>{
      const before=await rows(),beforeCalls=await calls();await mode('disable:'+accounts.member.id);
      try{const {text}=await invoke('member',{}, {withPhoto:true});assert.ok(text.includes('"code":"forbidden"'));}
      finally{await mode('off');await stack.setMembership(accounts.member.id,{role:'member',status:'active'});}
      assert.deepEqual(await rows(),before,'Revocation after application checks causes no insert');
      assert.equal(await calls(),beforeCalls+1,'Final database check handles the raced eligibility change');
    });
    await scenario('flight_create_invalid_confirmation_is_not_success',async()=>{
      const before=await rows(),beforeCalls=await calls();await mode('malformed');
      try{const {text}=await invoke('member',{}, {withPhoto:true});assert.ok(text.includes('"code":"unavailable"'));assert.ok(!text.includes('private-flight-error-canary'));}
      finally{await mode('off');}
      assert.equal((await rows()).length,before.length+1,'Malformed confirmation may follow a committed flight');
      assert.equal(await calls(),beforeCalls+1,'Malformed confirmation does not trigger another insert');
    });
    await scenario('flight_create_lost_response_is_unconfirmed_without_retry',async()=>{
      const before=await rows(),beforeCalls=await calls();await mode('lost');
      try{const {text}=await invoke('member',{}, {withPhoto:true});assert.ok(text.includes('"code":"unavailable"'));assert.ok(!text.includes('"code":"created"'));}
      finally{await mode('off');}
      assert.equal((await rows()).length,before.length+1,'Response loss can follow one committed flight');
      assert.equal(await calls(),beforeCalls+1,'Write must not retry automatically');
    });
    await scenario('flight_form_page_gates_and_native_validation_recovery',async()=>{
      const anonymous=await app.request('/dashboard/flights/new');assert.equal(anonymous.status,307);
      for(const header of ['cache-control','cdn-cache-control','netlify-cdn-cache-control'])assert.match(anonymous.headers.get(header)??'',/no-store/);
      for(const label of ['noProfile','adminNoProfile','disabled']){
        const html=await (await app.request('/dashboard/flights/new',{session:sessions[label]})).text();
        assert.ok(!html.includes('name="visibility"'),'Ineligible visitors cannot see a posting form');
        if(label!=='disabled')assert.ok(html.includes('Complete your pilot profile first'));
      }
      const formPage=await (await app.request('/dashboard/flights/new',{session:sessions.member})).text();
      assert.match(formPage,/<button(?=[^>]*type="button")(?=[^>]*aria-controls="flight-departure_local_date-calendar")[^>]*>Choose departure date<\/button>/);
      assert.match(formPage,/<button(?=[^>]*type="button")(?=[^>]*aria-controls="flight-departure_local_time")[^>]*>Choose departure time<\/button>/);
      assert.match(formPage,/<input(?=[^>]*name="aircraft_description")(?=[^>]*placeholder="1972 Cessna 172L")[^>]*>/);
      const before=await rows(),beforeCalls=await calls();
      const {text}=await invoke('member',{visibility:'PRIVATE',recipient_ids:JSON.stringify([accounts.noProfile.id]),departure_local_date:'2030-11-03',departure_local_time:'01:30:15',departure_timezone:'America/Los_Angeles'},{page:true,transport:'native'});
      assert.ok(text.includes('This local time occurs twice.'));
      assert.match(text,/<input(?=[^>]*name="departure_local_date")(?=[^>]*type="date")(?=[^>]*value="2030-11-03")[^>]*>/,'Native validation failure retains the exact calendar date');
      assert.match(text,/<input(?=[^>]*name="departure_local_time")(?=[^>]*type="time")(?=[^>]*step="60")(?=[^>]*value="01:30")[^>]*>/,'Native validation recovery displays departure time at minute precision');
      assert.ok(text.includes('flight-departure_occurrence-error'));
      assert.match(text,/<input(?=[^>]*id="flight-recipient-certificate")(?=[^>]*type="text")[^>]*>/);
      assert.match(text,/<input(?=[^>]*id="flight-recipient-rating")(?=[^>]*type="text")[^>]*>/);
      assert.match(text,/<button[^>]*type="button"[^>]*>Apply filters<\/button>/);
      assert.match(text,/<button[^>]*type="button"[^>]*>Clear filters<\/button>/);
      assert.ok(text.includes('aria-invalid="true"'));assert.ok(text.includes('role="alert"'));
      const selected=[...text.matchAll(/<input\b[^>]*>/g)].find(match=>match[0].includes('name="visibility"')&&match[0].includes('value="PRIVATE"'))?.[0];
      assert.match(selected??'',/checked/,'Native validation failure preserves PRIVATE choice');
      assert.deepEqual(await rows(),before);assert.equal(await calls(),beforeCalls);
    });
    await scenario('flight_form_native_and_fetched_publish_result',async()=>{
      for(const transport of ['native','fetched'])for(const visibility of ['NETWORK','PRIVATE']){
        const before=await rows(),beforeCalls=await calls();const {text}=await invoke('member',{visibility,aircraft_description:'1980 - Piper - PA-28-181 Archer II',...(visibility==='PRIVATE'?{recipient_ids:JSON.stringify([accounts.noProfile.id])}:{})},{page:true,transport,withPhoto:true});
        assert.ok(text.includes(visibility==='NETWORK'?'Flight published to the Volo network.':'Private flight published to your selected pilots.'));
        if(transport==='native'){assert.ok(text.includes('Flight reference:'));assert.ok(!text.includes('name="visibility"'),'Confirmed native result removes the submit form');}
        const added=(await rows()).filter(row=>!before.some(old=>old.id===row.id));
        assert.equal(added.length,1);assert.equal(added[0].owner_id,accounts.member.id);assert.equal(added[0].visibility,visibility,'Posting preserves the explicit audience');
        const ownerRead=await checked(clients.member.from('flights').select('id').eq('id',added[0].id));assert.equal(ownerRead.length,1);
        const unrelated=await checked(clients.admin.from('flights').select('id').eq('id',added[0].id));assert.equal(unrelated.length,visibility==='NETWORK'?1:0,'Unrelated active admin has no private bypass');
        const route='/api/flights/'+added[0].id+'/aircraft-photo';
        const listing='/dashboard/flights?departureAirport=KPAO&destinationAirport=KPAO&dateFrom='+date+'&dateTo='+date;
        for(const href of [listing,'/dashboard/flights/'+added[0].id]){
          const html=await (await app.request(href,{session:sessions.member})).text();
          assert.ok(html.includes('1980 Piper PA-28-181 Archer II'),'Visible flight presents the standardized aircraft description');
          assert.ok(html.includes('src="'+route+'"'),'Visible flight presents the matching aircraft photo');
        }
        if(visibility==='PRIVATE'){
          assert.deepEqual(await checked(admin.from('flight_recipients').select('user_id').eq('flight_id',added[0].id)),[{user_id:accounts.noProfile.id}]);
          const photo=await app.request(route,{session:sessions.noProfile});
          assert.equal(photo.status,200);
          assert.equal(photo.headers.get('content-type'),'image/webp');
          assert.match(photo.headers.get('cache-control')??'',/no-store/);
          assert.equal(Buffer.from(await photo.arrayBuffer()).subarray(8,12).toString(),'WEBP');
          assert.equal((await app.request(route,{session:sessions.admin})).status,404);
          const unrelatedBoard=await (await app.request(listing,{session:sessions.admin})).text();
          assert.ok(!unrelatedBoard.includes(route),'Unrelated sessions do not receive private aircraft photo URLs');
          assert.equal((await app.request(route)).status,404);
          assert.equal((await checked(clients.noProfile.from('flights').select('id').eq('id',added[0].id))).length,1,'Selected active pilot can read');
        }
        assert.equal(await calls(),beforeCalls+1);
      }
    });
    await scenario('legacy_flight_requires_photo_on_first_edit_and_retains_it_on_later_edits',async()=>{
      const legacy=await checked(admin.from('flights').insert({
        owner_id:accounts.member.id,departure_airport:'KPAO',destination_airport:'KSQL',
        departure_at:new Date(Date.now()+2*86400000).toISOString(),departure_timezone:'UTC',
        aircraft_description:'Owned legacy C172',pilot_places:2,visibility:'NETWORK',
      }).select('id').single());
      const route='/dashboard/flights/'+legacy.id;
      const legacyDetail=await app.request(route,{session:sessions.member});
      assert.equal(legacyDetail.status,200);
      const legacyHtml=await legacyDetail.text();
      assert.ok(legacyHtml.includes('Owned legacy C172'));
      assert.ok(!legacyHtml.includes('src="/api/flights/'+legacy.id+'/aircraft-photo"'));
      assert.equal((await app.request('/api/flights/'+legacy.id+'/aircraft-photo',{session:sessions.member})).status,404);
      const malformed=await app.request('/api/flights/aircraft-photo',{session:sessions.member,method:'POST',
        headers:{Origin:app.origin,'Content-Type':'image/webp'},body:Buffer.from('not an image')});
      assert.equal(malformed.status,422);
      const saved=(fields)=>app.editPageAction(legacy.id,fields,{session:sessions.member,transport:'native'});
      const denied=await saved({notes:'Should not save without a photo'});
      assert.match(await denied.text(),/Upload an aircraft photo before saving/);
      const upload=await app.uploadFlightPhoto(sessions.member);
      const accepted=await saved({notes:'Saved with a photo',aircraft_photo:upload});
      assert.match(await accepted.text(),/Flight updated/);
      const post=await app.request(route,{session:sessions.member});
      assert.match(await post.text(),/alt="Aircraft for this flight"/);
      const update=await saved({notes:'Keep the existing photo'});
      assert.match(await update.text(),/Flight updated/);
      assert.equal((await app.request('/api/flights/'+legacy.id+'/aircraft-photo',{session:sessions.member})).status,200);
    });
    await scenario('flight_duplicate_prefills_an_owner_draft_and_posts_an_independent_flight',async()=>{
      const source=await checked(admin.from('flights').insert({
        owner_id:accounts.member.id,departure_airport:'KPAO',destination_airport:'KSQL',
        departure_at:'2030-11-03T09:30:00Z',departure_timezone:'America/Los_Angeles',
        aircraft_description:'1972 Cessna 172L',pilot_places:3,visibility:'PRIVATE',notes:'Breakfast flight',
      }).select('id,updated_at').single());
      await checked(admin.from('flight_recipients').insert({flight_id:source.id,user_id:accounts.admin.id}));
      const originalRequest=await checked(admin.from('flight_requests').insert({
        flight_id:source.id,requester_id:accounts.admin.id,introductory_note:'Original request',
      }).select('id').single());
      const detail='/dashboard/flights/'+source.id,route='/dashboard/flights/new?duplicate='+source.id;
      const post=await (await app.request(detail,{session:sessions.member})).text();
      assert.ok(post.includes('href="'+route+'"')&&post.includes('Duplicate flight'));
      const otherDetail=await (await app.request(detail,{session:sessions.admin})).text();
      assert.ok(otherDetail.includes('Breakfast flight'),'Original recipient can see the source flight');
      assert.ok(!otherDetail.includes(route),'Only the owner sees the duplicate action');
      for(const path of [route,route+'&duplicate='+source.id]){
        const denied=await (await app.request(path,{session:path===route?sessions.admin:sessions.member})).text();
        assert.ok(!denied.includes('Breakfast flight')&&!denied.includes('name="visibility"'),'Invalid or non-owner duplicate links cannot display a draft');
      }
      const before=await rows(),beforeCalls=await calls();
      const html=await (await app.request(route,{session:sessions.member})).text();
      const input=(name)=>[...html.matchAll(/<input\b[^>]*>/g)].find(match=>match[0].includes('name="'+name+'"'))?.[0]??'';
      assert.match(html,/<h1[^>]*>Duplicate flight<\/h1>/);
      assert.match(html,/<button[^>]*type="submit"[^>]*>Post flight<\/button>/);
      for(const [name,value] of Object.entries({departure_airport:'KPAO',destination_airport:'KSQL',departure_local_date:'',
        departure_local_time:'01:30',departure_timezone:'America/Los_Angeles',aircraft_description:'1972 Cessna 172L',pilot_places:'3',recipient_ids:'[]'})){
        assert.ok(input(name).includes('value="'+value+'"'),name+' starts with the expected value');
      }
      assert.match(html,/<input(?=[^>]*name="visibility")(?=[^>]*value="PRIVATE")(?=[^>]*checked)[^>]*>/);
      assert.match(html,/<textarea[^>]*name="notes"[^>]*>Breakfast flight<\/textarea>/);
      assert.ok(!input('aircraft_photo')&&!input('flight_id')&&!input('expected_updated_at'));
      assert.deepEqual(await rows(),before);assert.equal(await calls(),beforeCalls);
      const fields={departure_airport:'KPAO',destination_airport:'KHAF',departure_local_date:date,departure_local_time:'01:30',
        departure_timezone:'America/Los_Angeles',aircraft_description:'1972 Cessna 172L',pilot_places:'3',notes:'Breakfast flight',
        visibility:'PRIVATE',recipient_ids:'[]',aircraft_photo:await app.uploadFlightPhoto(sessions.member)};
      const submit=(values)=>app.createFlight(values,{page:true,transport:'native',session:sessions.member,postRoute:route,formHtml:html});
      const missingDate=await (await submit({...fields,departure_local_date:''})).text();
      assert.ok(missingDate.includes('Enter a valid departure date.'));
      const missingRecipient=await (await submit(fields)).text();
      assert.ok(missingRecipient.includes('Select at least one pilot for a private flight.'));
      assert.deepEqual(await rows(),before);assert.equal(await calls(),beforeCalls);
      const posted=await (await submit({...fields,recipient_ids:JSON.stringify([accounts.noProfile.id])})).text();
      assert.ok(posted.includes('Private flight published to your selected pilots.'));
      const [added,...extra]=(await rows()).filter(row=>!before.some(old=>old.id===row.id));
      assert.ok(added);assert.equal(extra.length,0);assert.equal(added.owner_id,accounts.member.id);
      assert.deepEqual(await checked(admin.from('flights').select('id,updated_at').eq('id',source.id).single()),source);
      assert.deepEqual(await checked(admin.from('flight_requests').select('id').eq('flight_id',source.id)),[originalRequest]);
      assert.deepEqual(await checked(admin.from('flight_requests').select('id').eq('flight_id',added.id)),[]);
      assert.deepEqual(await checked(admin.from('flight_recipients').select('user_id').eq('flight_id',added.id)),[{user_id:accounts.noProfile.id}]);
      assert.deepEqual(await checked(admin.from('flight_recipients').select('user_id').eq('flight_id',source.id)),[{user_id:accounts.admin.id}]);
      const newFlight=await checked(admin.from('flights').select('destination_airport,aircraft_description,notes,pilot_places').eq('id',added.id).single());
      assert.deepEqual(newFlight,{destination_airport:'KHAF',aircraft_description:'1972 Cessna 172L',notes:'Breakfast flight',pilot_places:3});
    });
    await scenario('flight_form_requires_one_approved_visibility_mode',async()=>{
      const html=await (await app.request('/dashboard/flights/new',{session:sessions.member})).text();
      const radios=[...html.matchAll(/<input\b[^>]*>/g)].filter(match=>match[0].includes('name="visibility"'));
      assert.equal(radios.length,2);assert.ok(radios.every(match=>match[0].includes('type="radio"')&&!match[0].includes('checked')),'No silent public default');
      for(const transport of ['native','fetched'])for(const visibility of [undefined,'','GROUP','private','private-canary']){
        const before=await rows(),beforeCalls=await calls();const {text}=await invoke('member',{visibility},{page:true,transport});
        assert.ok(text.includes('Choose NETWORK or PRIVATE visibility.'));assert.ok(!text.includes('private-canary'));
        assert.deepEqual(await rows(),before);assert.equal(await calls(),beforeCalls,'Invalid visibility never reaches creation RPC');
      }
    });
    await scenario('recurring_flights_use_local_dates_and_independent_private_occurrences',async()=>{
      const before=await rows();
      const dates=['2030-03-09','2030-03-10'];
      const selected=JSON.stringify([accounts.admin.id]);
      const common={visibility:'PRIVATE',recipient_ids:selected,departure_local_date:dates[0],
        departure_timezone:'America/Los_Angeles',series_dates:JSON.stringify(dates)};
      const rejected=await invoke('member',{...common,departure_local_time:'02:30'},{page:true,transport:'native'});
      assert.ok(rejected.text.includes('2030-03-10 has no departure at that local time'));
      assert.deepEqual(await rows(),before);
      const published=await invoke('member',{...common,departure_local_time:'10:00'},{page:true,transport:'native',withPhoto:true});
      assert.ok(published.text.includes('2 flights published.'));
      const added=(await rows()).filter(row=>!before.some(old=>old.id===row.id)).sort((a,b)=>a.departure_at.localeCompare(b.departure_at));
      assert.deepEqual(added.map(flight=>new Date(flight.departure_at).toISOString()),['2030-03-09T18:00:00.000Z','2030-03-10T17:00:00.000Z']);
      for(const flight of added){
        assert.equal(flight.owner_id,accounts.member.id);assert.equal(flight.visibility,'PRIVATE');
        assert.deepEqual(await checked(admin.from('flight_recipients').select('user_id').eq('flight_id',flight.id)),[{user_id:accounts.admin.id}]);
        assert.equal((await app.request('/api/flights/'+flight.id+'/aircraft-photo',{session:sessions.admin})).status,200);
        assert.equal((await app.request('/api/flights/'+flight.id+'/aircraft-photo',{session:sessions.noProfile})).status,404);
      }
      await checked(admin.from('flight_requests').insert({flight_id:added[0].id,requester_id:accounts.admin.id,introductory_note:'First departure only'}));
      assert.deepEqual(await checked(admin.from('flight_requests').select('id').eq('flight_id',added[1].id)),[]);
      const invalidArgs={p_departure_airport:'KPAO',p_destination_airport:'KSQL',p_departure_timezone:'UTC',
        p_departures_at:['2030-03-09T10:00:00Z','2030-03-10T11:00:00Z'],p_aircraft_description:'C172',
        p_pilot_places:2,p_notes:'',p_visibility:'NETWORK',p_photo_upload_id:await app.uploadFlightPhoto(sessions.member)};
      const beforeInvalid=await rows();
      assert.equal((await clients.member.rpc('publish_recurring_flights',invalidArgs).retry(false)).error?.code,'22023');
      assert.deepEqual(await rows(),beforeInvalid);
    });
    await scenario('flight_picker_private_requires_selection_and_recovers_invalid_selection',async()=>{
      for(const transport of ['native','fetched'])for(const recipient_ids of [undefined,'[]',JSON.stringify([accounts.disabled.id])]){
        const before=await rows(),beforeCalls=await calls();
        const {text}=await invoke('member',{visibility:'PRIVATE',recipient_ids},{page:true,transport,withPhoto:recipient_ids?.includes(accounts.disabled.id)===true});
        assert.ok(text.includes(recipient_ids?.includes(accounts.disabled.id)?'Some selected pilots are no longer eligible.':'Select at least one pilot for a private flight.'));
        if(transport==='native'){
          assert.ok(text.includes('flight-recipient-error'));
          if(recipient_ids?.includes(accounts.disabled.id))assert.ok(text.includes(accounts.disabled.id),'Valid IDs survive a server validation failure');
        }
        assert.deepEqual(await rows(),before,'No invalid private flight is published');
        assert.equal(await calls(),beforeCalls+(recipient_ids?.includes(accounts.disabled.id)?1:0));
      }
      const before=await rows(),beforeCalls=await calls();
      const {text}=await invoke('member',{recipient_ids:JSON.stringify([accounts.admin.id])},{page:true});
      assert.ok(text.includes('Choose valid recipients for a PRIVATE flight.'));assert.deepEqual(await rows(),before);assert.equal(await calls(),beforeCalls,'NETWORK rejects stale recipient payload');
    });
    await scenario('flight_form_uncertain_result_retains_values_and_blocks_submit',async()=>{
      const before=await rows(),beforeCalls=await calls();await mode('lost');
      try{
        const {text}=await invoke('member',{notes:'Owned uncertain form notes'},{page:true,transport:'native',withPhoto:true});
        assert.ok(text.includes('Verify your flights before trying again.'));assert.ok(text.includes('Owned uncertain form notes'));
        assert.match(text,/<fieldset[^>]*disabled/,'An unconfirmed result blocks immediate resubmission');
        assert.ok(!text.includes('Flight published to the Volo network.'));
      }finally{await mode('off');}
      assert.equal((await rows()).length,before.length+1);assert.equal(await calls(),beforeCalls+1);
    });
    await verifyRecipientSelection({stack,app,scenario,accounts,sessions,clients,admin,fields});
    }
    await verifyUpcomingFlightFeed({stack,app,scenario,accounts,sessions,clients,admin});
  }finally{
    const ownedFlights=await rows();
    if(ownedFlights.length){
      const ownedFlightIds=ownedFlights.map(row=>row.id);
      await checked(admin.from('flight_requests').delete().in('flight_id',ownedFlightIds));
      await checked(admin.from('flight_recipients').delete().in('flight_id',ownedFlightIds));
    }
    await checked(admin.from('flights').delete().in('owner_id',Object.values(accounts).map(a=>a.id)));
    for(const account of Object.values(accounts))await stack.removeOwnedProfile(account.id);
    for(const client of Object.values(clients))await client.auth.stopAutoRefresh();
  }
}
