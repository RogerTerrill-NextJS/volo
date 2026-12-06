import assert from 'node:assert/strict';
import {test} from 'node:test';
import {emptyFlightForm,flightFormResult} from '../lib/flights/form-state.ts';

test('an owner can start a duplicate draft without copying dates, recipients or flight identity',async()=>{
 const {getFlightDuplicate}=await import('../lib/flights/duplicate-query.ts');
 const id='18300000-0000-4000-8000-000000000001',owner='18300000-0000-4000-8000-000000000002';
 const flight={id,owner_id:owner,departure_airport:'KPAO',destination_airport:'KSQL',departure_at:'2030-11-03T09:30:00.000000Z',departure_timezone:'America/Los_Angeles',
  departure_local_date:'2030-11-03',aircraft_description:'1972 Cessna 172L',pilot_places:3,visibility:'PRIVATE',notes:'Breakfast flight',status:'completed',isPast:true,isOwn:true,photoAvailable:true} as const;
 const ports={detail:async()=>({status:'authorized',flight,pilot:null} as const),moderation:async()=>({status:'authorized',hidden:false} as const)};
 assert.deepEqual(await getFlightDuplicate(id,owner,ports),{status:'authorized',sourceId:id,initial:{...emptyFlightForm,values:{
  departure_airport:'KPAO',destination_airport:'KSQL',departure_local_time:'01:30',departure_timezone:'America/Los_Angeles',
  aircraft_description:'1972 Cessna 172L',pilot_places:'3',visibility:'PRIVATE',notes:'Breakfast flight',
 }}});
 assert.deepEqual(await getFlightDuplicate(id,id,ports),{status:'missing'});
 assert.deepEqual(await getFlightDuplicate(id,owner,{...ports,moderation:async()=>({status:'authorized',hidden:true})}),{status:'missing'});
 assert.deepEqual(await getFlightDuplicate([id,id],owner,{...ports,detail:async()=>assert.fail('Invalid links cannot read the source')}),{status:'missing'});
});

test('aircraft labels format known year-first descriptions and preserve legacy details',async()=>{
 const {formatAircraftDescription}=await import('../lib/flights/aircraft-description.ts');
 for(const [description,expected] of [
  ['1972 – Cessna – 172L','1972 Cessna 172L'],
  ['2005   Cirrus SR22','2005 Cirrus SR22'],
  ['1980 - Piper - PA-28-181 Archer II','1980 Piper PA-28-181 Archer II'],
  ['Owned legacy C172','Owned legacy C172'],
  ['Cessna 172L','Cessna 172L'],
 ])assert.equal(formatAircraftDescription(description),expected);
});

test('failed creation retains only bounded editable values without protected data',()=>{
 const form=new FormData();form.set('departure_airport',' kpao ');form.set('notes','😀'.repeat(2100));
 form.set('owner_id','private-canary');form.set('$ACTION_0','secret-canary');form.set('visibility','PRIVATE');
 const state=flightFormResult(emptyFlightForm,form,{code:'invalid_input',fieldErrors:{notes:'Use at most 2,000 characters.'}});
 assert.equal(state.status,'editing');assert.equal(state.values.departure_airport,' kpao ');
 assert.equal([...state.values.notes!].length,2000);assert.ok(state.fieldErrors.notes);
 assert.ok(!JSON.stringify(state).includes('canary'));assert.equal(state.values.visibility,'PRIVATE');
});
test('uncertain writes block immediate resubmission; confirmed writes clear entered values',()=>{
 const form=new FormData();form.set('notes','My notes');form.set('visibility','NETWORK');
 for(const code of ['unavailable','internal_error']){
  const state=flightFormResult(emptyFlightForm,form,{code});assert.equal(state.status,'unconfirmed');
  assert.match(state.message!,/verify/i);assert.equal(state.values.notes,'My notes');
 }
 const saved=flightFormResult(emptyFlightForm,form,{code:'created',flightId:'17700000-0000-4000-8000-000000000001'});
 assert.equal(saved.status,'created');assert.equal(saved.flightId,'17700000-0000-4000-8000-000000000001');assert.deepEqual(saved.values,{});
 const malformed=flightFormResult(saved,form,{code:'created',flightId:'private-canary'});
 assert.equal(malformed.status,'unconfirmed');assert.equal(malformed.flightId,undefined);
 const denied=flightFormResult(saved,form,{code:'forbidden',message:'private-canary'});
 assert.equal(denied.status,'denied');assert.ok(!denied.message!.includes('canary'));
});
test('visibility feedback preserves only approved modes and confirms the chosen audience',()=>{
 const form=new FormData();form.set('visibility','PRIVATE');
 const failed=flightFormResult(emptyFlightForm,form,{code:'invalid_input',fieldErrors:{visibility:'Choose NETWORK or PRIVATE visibility.'}});
 assert.equal(failed.values.visibility,'PRIVATE');assert.ok(failed.fieldErrors.visibility);
 const saved=flightFormResult(emptyFlightForm,form,{code:'created',flightId:'17800000-0000-4000-8000-000000000001'});
 assert.equal(saved.status,'created');assert.match(saved.message!,/private/i);assert.match(saved.message!,/only you/i);assert.ok(!saved.message!.includes('Volo network'));
 for(const mode of ['GROUP','private-canary','']){
  form.set('visibility',mode);
  const invalid=flightFormResult(emptyFlightForm,form,{code:'invalid_input',fieldErrors:{visibility:'Choose NETWORK or PRIVATE visibility.'}});
  assert.equal(invalid.values.visibility,undefined);assert.ok(invalid.fieldErrors.visibility);assert.ok(!JSON.stringify(invalid).includes(mode||'private-canary'));
 }
});
test('validation recovery retains bounded recipient IDs with picker feedback and never submitted labels',()=>{
 const id='18000000-0000-4000-8000-000000000001';
 const form=new FormData();form.set('visibility','PRIVATE');form.set('recipient_ids',JSON.stringify([id]));form.set('recipient_names','private-canary');
 const state=flightFormResult(emptyFlightForm,form,{code:'invalid_input',fieldErrors:{recipient_ids:'Choose valid pilots.'}});
 assert.deepEqual(state.recipientIds,[id]);assert.ok(state.fieldErrors.recipient_ids);assert.equal(state.fieldErrors.visibility,undefined);
 assert.ok(!JSON.stringify(state).includes('private-canary'));
 form.set('visibility','NETWORK');
 assert.deepEqual(flightFormResult(state,form,{code:'invalid_input'}).recipientIds,[]);
 form.set('visibility','PRIVATE');form.set('recipient_ids','["private-canary"]');
 assert.deepEqual(flightFormResult(state,form,{code:'invalid_input'}).recipientIds,[]);
 form.set('recipient_ids',JSON.stringify([id]));
 assert.deepEqual(flightFormResult(state,form,{code:'created',flightId:id,recipientCount:1}).recipientIds,[]);
});

test('departure time control opens the native picker and keeps a typing fallback',async()=>{
 const {openDepartureTimePicker}=await import('../lib/flights/time-picker.ts');
 const calls:string[]=[];
 const input={disabled:false,readOnly:false,value:'13:42:15',
  focus(){calls.push('focus');},
  showPicker(){assert.equal(this,input);calls.push('picker');},
 };
 openDepartureTimePicker(input);
 assert.deepEqual(calls.splice(0),['focus','picker']);
 assert.equal(input.value,'13:42:15');
 openDepartureTimePicker({disabled:false,readOnly:false,focus:()=>calls.push('focus')});
 openDepartureTimePicker({...input,showPicker(){throw new DOMException('No picker','NotSupportedError');}});
 assert.deepEqual(calls.splice(0),['focus','focus']);
 openDepartureTimePicker({...input,readOnly:true});
 openDepartureTimePicker({...input,disabled:true});
 assert.deepEqual(calls,[]);
});

test('posting validation retains the same departure time and timezone for either audience',()=>{
 const form=new FormData();
 form.set('departure_local_time','01:30:15');
 form.set('departure_timezone','America/Los_Angeles');
 for(const visibility of ['NETWORK','PRIVATE']){
  form.set('visibility',visibility);
  const state=flightFormResult(emptyFlightForm,form,{code:'invalid_input',fieldErrors:{departure_occurrence:'Choose an occurrence.'}});
  assert.equal(state.values.departure_local_time,'01:30:15');
  assert.equal(state.values.departure_timezone,'America/Los_Angeles');
  assert.equal(state.values.visibility,visibility);
 }
});
