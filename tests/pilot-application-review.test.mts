import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readReviewInput} from '../lib/auth/pilot-application-review-input.ts';

const identity={target_id:'00000000-0000-4000-8000-000000000269',revision:'2'};
const proof={verification_reference:'FAA Airmen Inquiry',verification_date:'2026-12-22',verification_outcome:'matched'};

test('approval requires an explicit decision with a dated credential match',()=>{
 const form={...identity,decision:'approved',confirmed:'yes',...proof};
 assert.equal(readReviewInput(form)?.decision,'approved');
 for(const change of [{confirmed:''},{verification_reference:''},{verification_date:'2026-02-31'},{verification_outcome:'inconclusive'},{revision:'1e2'},{status:'active'}]){
  assert.equal(readReviewInput({...form,...change}),null);
 }
});

test('information requests distinguish applicant-facing text from internal review notes',()=>{
 const form={...identity,decision:'additional_information_required',information_request:'  Confirm your home airport. ',internal_note:' Reviewed the prior submission.  '};
 const result=readReviewInput(form);
 assert.equal(result?.informationRequest,'Confirm your home airport.');
 assert.equal(result?.internalNote,'Reviewed the prior submission.');
 assert.equal(readReviewInput({...form,information_request:' '}),null);
 assert.equal(readReviewInput({...form,internal_note:'x'.repeat(2001)}),null);
 assert.equal(readReviewInput({...form,decision:'declined',confirmed:'yes'}),null);
});
