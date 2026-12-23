import {memberAdminUuid} from './member-admin-validation.ts';

export const reviewDecisions=['under_review','additional_information_required','approved','declined'] as const;
type Decision=typeof reviewDecisions[number];
const verificationOutcomes=['matched','inconclusive','mismatch'] as const;
type Outcome=typeof verificationOutcomes[number];

function text(value:unknown,max:number):string|undefined|null {
 if(value===undefined)return undefined;
 if(typeof value!=='string'||!value.isWellFormed()||value.includes('\0'))return null;
 const normalized=value.replace(/\r\n?/g,'\n').trim();
 return [...normalized].length>max?null:normalized||undefined;
}
function calendarDate(value:string){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
 const parsed=new Date(value+'T00:00:00Z');
 return Number.isFinite(+parsed)&&parsed.toISOString().slice(0,10)===value;
}

export function readReviewInput(value:unknown){
 if(!value||typeof value!=='object'||Array.isArray(value))return null;
 const fields=value as Record<string,unknown>;
 if(Object.keys(fields).some(key=>!['target_id','revision','decision','confirmed','information_request','internal_note','verification_reference','verification_date','verification_outcome'].includes(key)))return null;
 if(typeof fields.target_id!=='string'||!memberAdminUuid.test(fields.target_id)||
   typeof fields.revision!=='string'||!/^[1-9]\d{0,15}$/.test(fields.revision)||!Number.isSafeInteger(Number(fields.revision))||
   !reviewDecisions.includes(fields.decision as Decision))return null;
 const decision=fields.decision as Decision;
 const informationRequest=text(fields.information_request,1000),internalNote=text(fields.internal_note,2000),
   verificationReference=text(fields.verification_reference,300),verificationDate=text(fields.verification_date,10),
   verificationOutcome=text(fields.verification_outcome,20);
 if(informationRequest===null||internalNote===null||verificationReference===null||verificationDate===null||verificationOutcome===null)return null;
 if(Boolean(informationRequest)!==(decision==='additional_information_required'))return null;
 if((decision==='approved'||decision==='declined')&&fields.confirmed!=='yes')return null;
 if(fields.confirmed!==undefined&&fields.confirmed!=='yes')return null;
 if(verificationReference||verificationDate||verificationOutcome){
  if(!verificationReference||!verificationDate||!calendarDate(verificationDate)||!verificationOutcomes.includes(verificationOutcome as Outcome))return null;
 }
 if(decision==='approved'&&verificationOutcome!=='matched')return null;
 if(decision==='under_review'&&(internalNote||verificationReference))return null;
 return {targetId:fields.target_id,revision:Number(fields.revision),decision,informationRequest,internalNote,
  verificationReference,verificationDate,verificationOutcome:verificationOutcome as Outcome|undefined};
}
