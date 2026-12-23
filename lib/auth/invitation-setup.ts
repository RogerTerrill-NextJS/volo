import 'server-only';
import {cookies} from 'next/headers';
import {createServerSupabaseClient} from '../supabase/server.ts';
import {createConfirmationStore} from './invitation-confirmation-store.ts';
import {confirmationDigest,isConfirmationSecret} from './invitation-confirmation-crypto.ts';
import {createConfirmationAuthTransport,verifyConfirmationSession} from './invitation-confirmation-auth.ts';
import {completionCsrf} from './invitation-completion-input.ts';
import {parseMutationOrigin} from './mutation-origin.mjs';
const setupCookieNames={secure:'__Host-volo-setup',local:'volo-setup'};
export function confirmationCookieNames(origin:string){
 const url=new URL(parseMutationOrigin(origin,true)),secure=url.protocol==='https:';
 return {confirmation:secure?'__Host-volo-confirmation':'volo-confirmation',setup:secure?setupCookieNames.secure:setupCookieNames.local,recovery:secure?'__Host-volo-recovery':'volo-recovery',secure};
}
export async function getVerifiedInvitationSetup():Promise<{status:'authorized';invitationId:string;version:number;authorizationId:string;expiresAt:string}|{status:'denied'|'unavailable'}>{
 const transport=createConfirmationAuthTransport();
 try{
  const cookieStore=await cookies();
  if(!cookieStore.has(setupCookieNames.secure)&&!cookieStore.has(setupCookieNames.local))return {status:'denied'};
  const origin=parseMutationOrigin(process.env.VOLO_MUTATION_ORIGIN??'',true),name=confirmationCookieNames(origin).setup;
  const cookie=cookieStore.get(name)?.value;if(!isConfirmationSecret(cookie))return {status:'denied'};
  const client=await createServerSupabaseClient({cookieMode:'read-only',fetch:transport.fetch});
  const verified=await verifyConfirmationSession(client);if(transport.isUnavailable())return {status:'unavailable'};
  if(verified.code!=='verified')return {status:verified.code};
  const result=await createConfirmationStore().readSetup({setupDigest:confirmationDigest(cookie),identity:verified.identity,origin});
  if(result.code!=='authorized')return {status:result.code};
  return {status:'authorized',invitationId:result.invitationId,version:result.version,authorizationId:result.authorizationId,expiresAt:result.expiresAt};
 }catch{return {status:'unavailable'};}finally{transport.close();}
}

/** VOLO-123 renders only this domain-separated value, never setup authority. */
export async function getInvitationCompletionCsrf():Promise<string|null>{
 try{const origin=parseMutationOrigin(process.env.VOLO_MUTATION_ORIGIN??'',true),cookie=(await cookies()).get(confirmationCookieNames(origin).setup)?.value;
  return isConfirmationSecret(cookie)?completionCsrf(cookie):null;
 }catch{return null;}
}
