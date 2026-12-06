import 'server-only';
import type {MutationPolicy} from '../auth/mutation';
import {flightMutationClient} from './client';
import {validateFlightPosting,validateFlightWithRecipients,type PostingValidation,type PostingField} from './recipients.ts';

import {aircraftPhotoRequired,aircraftPhotoRejected} from './aircraft-photo-input';

export type FlightCreateResult={code:'created';flightId:string;recipientCount:number;occurrenceCount?:number}
  |{code:'invalid_input';message:string;fieldErrors:Partial<Record<PostingField,string>>}
  |{code:'forbidden'|'unavailable';message:string};
const unavailable:FlightCreateResult={code:'unavailable',message:'Unable to confirm creation. Verify your flights before trying again.'};
const invalid:FlightCreateResult={code:'invalid_input',message:'Check the flight details and choose a future departure.',fieldErrors:{}};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Fresh identity/profile gates precede the session RPC; SQL independently checks both. */
export function flightCreatePolicy(requirePrivateRecipients=false,allowSeries=false):MutationPolicy<PostingValidation,FlightCreateResult>{
  return {
    allowedRoles:['member','admin'],requireCompleteProfile:true,
    parse(raw){
      const validate=allowSeries?validateFlightPosting:validateFlightWithRecipients;
      return {ok:true,value:validate(raw,Date.now(),requirePrivateRecipients)};
    },
    authorize(){return true;},
    async effect(_member,input){
      if(!input.ok)return {code:'invalid_input',message:input.message,fieldErrors:input.fieldErrors};
      if(!input.photoUploadId)return {code:'invalid_input',message:'Check the aircraft photo.',fieldErrors:{aircraft_photo:aircraftPhotoRequired}};
      try{
        const client=await flightMutationClient();
        const value=input.value;
        // No caller-selected identity/status. Empty optional text maps back to SQL NULL.
        const args={
          p_departure_airport:value.departure_airport,p_destination_airport:value.destination_airport,
          p_departure_timezone:value.departure_timezone,
          p_aircraft_description:value.aircraft_description,p_pilot_places:value.pilot_places,
          p_notes:value.notes??'',
          p_visibility:value.visibility,p_photo_upload_id:input.photoUploadId,
          ...(input.recipientIds.length?{p_recipient_ids:input.recipientIds}:{}),
        };
        const result=input.departures
          ?await client.rpc('publish_recurring_flights',{...args,p_departures_at:input.departures}).retry(false)
          :await client.rpc('publish_flight_with_photo',{...args,p_departure_at:value.departure_at}).retry(false);
        if(result.error){
          if(result.error.code==='22023'&&result.error.message==='Aircraft photo upload required')
            return {code:'invalid_input',message:'Check the aircraft photo.',fieldErrors:{aircraft_photo:aircraftPhotoRejected}};
          if(result.error.code==='42501')return {code:'forbidden',message:'Access denied.'};
          if(input.recipientIds.length&&result.error.code==='22023'&&result.error.message==='Invalid private selection')return {code:'invalid_input',message:'Check your private recipient selection.',fieldErrors:{recipient_ids:'Some selected pilots are no longer eligible. Review your selection and try again.'}};
          if(['22023','23502','23503','23514','22P02'].includes(result.error.code))return invalid;
          return unavailable;
        }
        const ids=input.departures?result.data:[result.data];
        if(!Array.isArray(ids)||ids.length!==(input.departures?.length??1)||new Set(ids).size!==ids.length||
          !ids.every((id):id is string=>typeof id==='string'&&uuid.test(id)))return unavailable;
        return {code:'created',flightId:ids[0],recipientCount:input.recipientIds.length,
          ...(input.departures?{occurrenceCount:ids.length}:{})};
      }catch{return unavailable;}
    },
  };
}
