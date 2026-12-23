import 'server-only';
import {getAccess} from './access';
import {memberAdminTime,memberAdminUuid} from './member-admin-validation';
import {flightMutationClient} from '../flights/client';
import type {Database} from '../supabase/database.types';

type ApplicationStatus=Database['public']['Enums']['pilot_application_status'];
export const reviewStatuses=['pending_verification','under_review','additional_information_required','approved','declined'] as const satisfies readonly ApplicationStatus[];
export type ReviewStatus=typeof reviewStatuses[number];
export function isReviewStatus(value:unknown):value is ReviewStatus{
 return reviewStatuses.some(status=>status===value);
}

type Summary={userId:string;email:string;status:ReviewStatus;submittedAt:string};
type Details={firstName:string;middleName?:string;lastName:string;certificate:string;certificateNumber:string;ratings:string[];homeAirport:string};
type ReviewEvent={revision:number;actorId:string;status:ReviewStatus;createdAt:string;internalNote:string|null;verificationReference:string|null;verificationDate:string|null;verificationOutcome:string|null};
type Application=Summary&{revision:number;informationRequest:string|null;details:Details|null;history:ReviewEvent[]};

function record(value:unknown):Record<string,unknown>{
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Invalid application response');
 return value as Record<string,unknown>;
}
function bounded(value:unknown,max:number):value is string{
 return typeof value==='string'&&value.isWellFormed()&&!value.includes('\0')&&[...value].length<=max;
}
function nullable(value:unknown,max:number):value is string|null{
 return value===null||bounded(value,max);
}
function summary(value:unknown):Summary{
 const row=record(value);
 if(typeof row.userId!=='string'||!memberAdminUuid.test(row.userId)||!bounded(row.email,254)||
  !isReviewStatus(row.status)||!memberAdminTime(row.submittedAt))throw Error('Invalid application summary');
 return {userId:row.userId,email:row.email,status:row.status,submittedAt:row.submittedAt};
}
function details(value:unknown):Details|null{
 if(value===null)return null;
 const row=record(value),{firstName,middleName,lastName,certificate,certificateNumber,ratings,homeAirport}=row;
 if(!bounded(firstName,120)||(middleName!==undefined&&!bounded(middleName,120))||!bounded(lastName,120)||
  !bounded(certificate,120)||!bounded(certificateNumber,120)||!bounded(homeAirport,120)||
  !Array.isArray(ratings)||ratings.length>20||!ratings.every(rating=>bounded(rating,120)))throw Error('Invalid application details');
 return {firstName,middleName,lastName,certificate,certificateNumber,ratings,homeAirport};
}
function event(value:unknown):ReviewEvent{
 const {revision,actorId,status,createdAt,internalNote,verificationReference,verificationDate,verificationOutcome}=record(value);
 if(typeof revision!=='number'||!Number.isSafeInteger(revision)||revision<1||
  typeof actorId!=='string'||!memberAdminUuid.test(actorId)||!isReviewStatus(status)||!memberAdminTime(createdAt)||
  !nullable(internalNote,2000)||!nullable(verificationReference,300)||!nullable(verificationDate,10)||!nullable(verificationOutcome,20))throw Error('Invalid review event');
 return {revision,actorId,status,createdAt,internalNote,verificationReference,verificationDate,verificationOutcome};
}

async function adminRead<T>(read:()=>Promise<T>){
 try{
  const before=await getAccess();
  if(before.status!=='authorized')return {status:before.status} as const;
  if(before.member.role!=='admin')return {status:'forbidden'} as const;
  const data=await read();
  const after=await getAccess();
  if(after.status!=='authorized')return {status:after.status} as const;
  if(after.member.role!=='admin'||after.member.userId!==before.member.userId)return {status:'forbidden'} as const;
  return {status:'authorized',data} as const;
 }catch{return {status:'unavailable'} as const;}
}

export async function listPilotApplicationReviews(status:ReviewStatus,after?:string){
 return adminRead(async()=>{
  const {data,error}=await (await flightMutationClient()).rpc('admin_list_pilot_applications',{p_status:status,p_after_user_id:after}).retry(false);
  if(error||!Array.isArray(data)||data.length>31)throw Error('Review list unavailable');
  const rows=data.map(summary);
  let previous=after??'';
  for(const row of rows){
   if(row.status!==status||row.userId<=previous)throw Error('Invalid review ordering');
   previous=row.userId;
  }
  return {rows:rows.slice(0,30),next:rows.length===31?rows[29].userId:undefined};
 });
}

export async function getPilotApplicationReview(userId:string){
 return adminRead(async():Promise<Application|null>=>{
  if(!memberAdminUuid.test(userId))return null;
  const {data,error}=await (await flightMutationClient()).rpc('admin_get_pilot_application',{p_user_id:userId}).retry(false);
  if(error)throw Error('Review record unavailable');
  if(data===null)return null;
  const row=record(data),base=summary(row);
  if(base.userId!==userId||typeof row.revision!=='number'||!Number.isSafeInteger(row.revision)||row.revision<1||
   !nullable(row.informationRequest,1000)||!Array.isArray(row.history)||row.history.length>50)throw Error('Invalid review record');
  return {...base,revision:row.revision,informationRequest:row.informationRequest,details:details(row.details),history:row.history.map(event)};
 });
}
