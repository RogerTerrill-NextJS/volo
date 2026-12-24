'use server';
import {refresh} from 'next/cache';
import {handleActionMutation} from '../../../../../lib/auth/action-mutation';
import {readReviewInput} from '../../../../../lib/auth/pilot-application-review-input';
import {flightMutationClient} from '../../../../../lib/flights/client';

const feedback:Record<string,string>={
 conflict:'The application changed. Reload the record and review the latest decision before trying again.',
 missing_details:'Approval requires a complete application submission.',
 invalid:'Check the credential verification and decision fields.',
 unavailable:'The application is unavailable. Refresh the record to check its status.',
};

export async function savePilotReview(_previous:string,form:FormData):Promise<string>{
 const result=await handleActionMutation<NonNullable<ReturnType<typeof readReviewInput>>,string|null>(form,{
  allowedRoles:['admin'],
  parse(value){
   const input=readReviewInput(value);
   return input?{ok:true,value:input}:{ok:false};
  },
  authorize:(member,input)=>member.userId!==input.targetId,
  async effect(_member,input){
   const {data,error}=await (await flightMutationClient()).rpc('admin_record_pilot_review',{
    p_user_id:input.targetId,p_expected_revision:input.revision,p_status:input.decision,
    p_information_request:input.informationRequest,p_internal_note:input.internalNote,
    p_verification_reference:input.verificationReference,p_verification_date:input.verificationDate,
    p_verification_outcome:input.verificationOutcome,
   }).retry(false);
   if(error)return error.code==='42501'?'forbidden':null;
   return data&&typeof data==='object'&&!Array.isArray(data)&&typeof data.code==='string'?data.code:null;
  },
 },16000);
 if(!result.ok){
  if(result.code==='invalid_input')return 'Check the required decision and verification fields.';
  if(result.code==='forbidden'||result.code==='unauthenticated')return 'Your account cannot review this application.';
  return 'The decision could not be confirmed. Refresh the record to check its status.';
 }
 if(result.data==='recorded'||result.data==='already_recorded'){refresh();return '';}
 if(result.data==='forbidden')return 'Your account cannot review this application.';
 return (result.data&&Object.hasOwn(feedback,result.data)?feedback[result.data]:null)??'The decision could not be confirmed. Refresh the record to check its status.';
}
