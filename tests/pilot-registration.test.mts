import assert from 'node:assert/strict';
import {test} from 'node:test';
import {parsePilotRegistration,readRegistrationPolicies} from '../lib/auth/pilot-registration-input.ts';

const policies=readRegistrationPolicies(JSON.stringify({
 terms:{url:'https://example.org/terms',version:'terms-v1'},
 privacy:{url:'https://example.org/privacy',version:'privacy-v1'},
}))!;
const form={revision:'0',first_name:' Avery ',middle_name:'',last_name:'Aviator',username:'Avery_Flies',
 certificate:'PPL-Private Pilot',certificate_number:'PILOT-001',ratings:'IR-Instrument Rating',
 home_airport:'kpao',accepted_terms:'yes',terms_version:'terms-v1',accepted_privacy:'yes',privacy_version:'privacy-v1'};

test('registration normalizes a complete application and accepts a draft revision',()=>{
 const result=parsePilotRegistration(form,policies);
 assert.ok(result.ok);
 assert.equal(result.value.username,'avery_flies');
 assert.equal(result.value.details.firstName,'Avery');
 assert.equal(result.value.details.homeAirport,'KPAO');
 assert.deepEqual(result.value.details.ratings,['IR-Instrument Rating']);
});
test('registration rejects unknown credentials, stale policies, missing consent and unsolicited upload fields',()=>{
 const invalidOverrides:Record<string,string>[]=[{certificate:'Unknown'},{ratings:'IR-Instrument Rating\nIR-Instrument Rating'},{accepted_terms:''},
  {terms_version:'terms-v0'},{revision:'-1'},{home_airport:'?KPAO'},{username:'a!'}, {photo_id:'unexpected'},{email:'someone@example.invalid'}];
 for(const options of invalidOverrides){
  assert.equal(parsePilotRegistration({...form,...options},policies).ok,false);
 }
});
test('registration requires two configured HTTPS policy links and versions',()=>{
 for(const value of [undefined,'{}','{"terms":{"url":"javascript:alert(1)","version":"1"}}']){
  assert.equal(readRegistrationPolicies(value),null);
 }
 assert.equal(policies.privacy.version,'privacy-v1');
});
