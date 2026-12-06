import type {FlightField} from './validation';
import {parseRecipientIds,type PostingField} from './recipients.ts';

export type FlightFormState={revision:number;status:'editing'|'created'|'updated'|'stale'|'unconfirmed'|'denied';values:Partial<Record<FlightField,string>>;recipientIds:string[];fieldErrors:Partial<Record<PostingField,string>>;message:string|null;flightId?:string;expectedUpdatedAt?:string};
export type FlightFormResult={code:string;message?:string;fieldErrors?:Partial<Record<PostingField,string>>;flightId?:string;recipientCount?:number;occurrenceCount?:number};
export const emptyFlightForm:FlightFormState={revision:0,status:'editing',values:{},recipientIds:[],fieldErrors:{},message:null};
export const duplicateFlightHref=(id:string)=>`/dashboard/flights/new?duplicate=${encodeURIComponent(id)}`;
const limits={departure_airport:8,destination_airport:8,departure_local_date:10,departure_local_time:8,departure_timezone:100,departure_occurrence:7,aircraft_description:500,pilot_places:10,notes:2000} as const;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function flightFormResult(previous:FlightFormState,form:FormData,result:FlightFormResult):FlightFormState{
 const revision=Number.isSafeInteger(previous?.revision)&&previous.revision>=0&&previous.revision<1000000?previous.revision+1:1;
 const visibility=form.get('visibility');
 const approvedVisibility=visibility==='NETWORK'||visibility==='PRIVATE'?visibility:undefined;
 if(result.code==='created'&&typeof result.flightId==='string'&&uuid.test(result.flightId)&&approvedVisibility)return {revision,status:'created',values:{},recipientIds:[],fieldErrors:{},message:result.occurrenceCount&&result.occurrenceCount>1?`${result.occurrenceCount} flights published.`:approvedVisibility==='PRIVATE'?(result.recipientCount&&result.recipientCount>0?'Private flight published to your selected pilots.':'Private flight published. Only you can see it; no other pilots have been selected.'):'Flight published to the Volo network.',flightId:result.flightId};
 const values:FlightFormState['values']={};
 // Never echo identity, action metadata or arbitrary fields into rendered state.
 for(const [key,limit] of Object.entries(limits)){
  const value=form.get(key);if(typeof value==='string')values[key as keyof typeof limits]=[...value].slice(0,limit).join('');
 }
 if(approvedVisibility)values.visibility=approvedVisibility;
 const recipientIds=approvedVisibility==='PRIVATE'?(parseRecipientIds(form.get('recipient_ids')??undefined)??[]):[];
 if(['created','unavailable','internal_error'].includes(result.code))return {revision,status:'unconfirmed',values,recipientIds,fieldErrors:{},message:'Unable to confirm publication. Verify your flights before trying again. Do not submit this flight again until you have checked whether it was published.'};
 const denied=['unauthenticated','forbidden','profile_required'].includes(result.code);
 const fieldErrors:FlightFormState['fieldErrors']={};
 if(result.code==='invalid_input')for(const key of [...Object.keys(limits),'visibility'] as FlightField[]){const error=result.fieldErrors?.[key];if(error)fieldErrors[key]=error;}
 if(result.code==='invalid_input'&&result.fieldErrors?.recipient_ids)fieldErrors.recipient_ids=result.fieldErrors.recipient_ids;
 if(result.code==='invalid_input'&&result.fieldErrors?.aircraft_photo)fieldErrors.aircraft_photo=result.fieldErrors.aircraft_photo;
 if(result.code==='invalid_input'&&result.fieldErrors?.series_dates)fieldErrors.series_dates=result.fieldErrors.series_dates;
 const message=result.code==='profile_required'?'Complete your pilot profile before posting a flight.':denied?'Your access could not be verified. Return to the dashboard before posting.':result.code==='too_large'?'Your flight details are too large. Shorten the aircraft description or notes.':'Check the highlighted flight fields.';
 return {revision,status:denied?'denied':'editing',values,recipientIds,fieldErrors,message};
}
