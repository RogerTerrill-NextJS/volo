import 'server-only';
import {flightFilterFields as fields,normalizeFlightFeedCriteria,readFlightBoardCategory,type FlightBoardCategory,type FlightFeedCriteria,type FlightFilterValues} from './feed-criteria.ts';
import {formatDeparture} from './time.ts';
export function flightFeedHref(criteria:FlightFeedCriteria,after?:string,category:FlightBoardCategory='all'):string{
 const params=new URLSearchParams();
 if(category!=='all')params.set('category',category);
 for(const field of fields)if(criteria[field])params.set(field,criteria[field]);
 if(after)params.set('after',after);
 return `/dashboard/flights${params.size?'?'+params.toString():''}`;
}
/** Preserve repeated parameters for query validation, never turn them into a silent choice. */
export function readFlightFeedSearch(query:Record<string,string|string[]|undefined>){
 const filters=Object.fromEntries(fields.map(field=>[field,query[field]]));
 const criteria=normalizeFlightFeedCriteria(filters);
 const values=Object.fromEntries(fields.map(field=>[field,criteria?.[field]??(typeof query[field]==='string'?query[field].trim().slice(0,field.endsWith('Airport')?32:10):'')])) as FlightFilterValues;
 return {
  input:{...filters,category:query.category,...(query.after===undefined?{}:{after:query.after})},
  category:readFlightBoardCategory(query.category),criteria,values,
 };
}
/** Cards display to seconds. Keep the original instant for <time>, cursors and edits. */
export function formatFeedDeparture(instant:string,zone:string){
 return formatDeparture(instant.replace(/\.\d{6}Z$/,'Z'),zone);
}

export function formatFlightBoardDeparture(instant:string,zone:string){
 const departure=formatFeedDeparture(instant,zone);
 if(!departure)return null;
 const value=new Date(instant);
 const timeZone=departure.timeZone;
 const date=new Intl.DateTimeFormat('en-US',{timeZone,weekday:'short',month:'short',day:'numeric',year:'numeric'}).format(value);
 const parts=new Intl.DateTimeFormat('en-US',{
  timeZone,hour:'numeric',minute:'2-digit',hour12:true,timeZoneName:'short',
  second:departure.localTime.length>5?'2-digit':undefined,
 }).formatToParts(value);
 const time=parts.filter(part=>part.type!=='timeZoneName').map(part=>part.value).join('').trim().replace(/\s+/g,' ');
 const shortZone=parts.find(part=>part.type==='timeZoneName')?.value;
 const zoneName=shortZone&&/^GMT[+-]/.test(shortZone)
  ?new Intl.DateTimeFormat('en-US',{timeZone,timeZoneName:'long'}).formatToParts(value).find(part=>part.type==='timeZoneName')?.value
  :shortZone;
 const {utcOffset}=departure;
 const zoneLabel=timeZone==='UTC'?'UTC':zoneName&&!/^GMT[+-]/.test(zoneName)?`${zoneName} (${utcOffset})`:utcOffset;
 return {date,time,zone:zoneLabel};
}
