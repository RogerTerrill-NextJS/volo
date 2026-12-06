import 'server-only';
import {getFlightDetail} from './detail-query.ts';
import {formatFeedDeparture} from './feed-view.ts';
import {emptyFlightForm,type FlightFormState} from './form-state.ts';
import {getFlightModerationState} from './moderation-state-query.ts';

type DuplicatePorts={
 detail:(id:string)=>ReturnType<typeof getFlightDetail>;
 moderation:(id:string)=>ReturnType<typeof getFlightModerationState>;
};
type DuplicateResult={status:'authorized';sourceId:string;initial:FlightFormState}
 |{status:'missing'|'unauthenticated'|'forbidden'|'unavailable'};

/** Copy only editable posting fields from a flight the current pilot owns. */
export async function getFlightDuplicate(source:unknown,viewerId:string,ports:DuplicatePorts={
 detail:getFlightDetail,moderation:getFlightModerationState,
}):Promise<DuplicateResult>{
 if(typeof source!=='string')return {status:'missing'};
 const detail=await ports.detail(source);
 if(detail.status!=='authorized')return {status:detail.status};
 const {flight}=detail;
 if(!flight.isOwn||flight.owner_id!==viewerId)return {status:'missing'};
 const moderation=await ports.moderation(flight.id);
 if(moderation.status!=='authorized')return {status:moderation.status};
 if(moderation.hidden)return {status:'missing'};
 const departure=formatFeedDeparture(flight.departure_at,flight.departure_timezone);
 if(!departure)return {status:'unavailable'};
 return {status:'authorized',sourceId:flight.id,initial:{...emptyFlightForm,values:{
  departure_airport:flight.departure_airport,
  destination_airport:flight.destination_airport,
  departure_local_time:departure.localTime,
  departure_timezone:flight.departure_timezone,
  aircraft_description:flight.aircraft_description,
  pilot_places:String(flight.pilot_places),
  visibility:flight.visibility,
  notes:flight.notes??'',
 }}};
}
