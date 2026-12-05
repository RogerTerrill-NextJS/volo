import 'server-only';
import type {AccessResult} from '../auth/access.ts';
import type {Database} from '../supabase/database.types';
import {normalizeAirportIdentifier} from '../validation/airport.ts';
import {hasAircraftPhoto} from './aircraft-photo-availability.ts';

import {flightFilterFields,isFlightFeedDate,normalizeFlightFeedCriteria,readFlightBoardCategory,type FlightBoardCategory,type FlightFeedCriteria} from './feed-criteria.ts';
type Position={departureAt:string;id:string};
export type FlightFeedPage={criteria:FlightFeedCriteria;after:Position|null;pageSize:number;now:string;category?:Exclude<FlightBoardCategory,'all'>};
export type FlightFeedPorts={access:()=>Promise<AccessResult>;now:()=>number;readPage:(page:FlightFeedPage,viewer:string)=>Promise<{rows:unknown;totalMatches:unknown}>;readAvailability:(ids:string[])=>Promise<unknown>};
export type FeedFlight=Pick<Database['public']['Tables']['flights']['Row'],'id'|'owner_id'|'departure_airport'|'destination_airport'|'departure_at'|'departure_timezone'|'departure_local_date'|'aircraft_description'|'pilot_places'|'visibility'> & {isOwn:boolean;photoAvailable?:boolean;remainingPlaces?:number;pendingDirection?:'sent'|'received';historicalStatus?:'cancelled'|'completed'};
export type FlightFeedResult={status:'authorized';rows:FeedFlight[];nextCursor:string|null;totalMatches:number}|{status:'unauthenticated'|'forbidden'|'unavailable'|'invalid'};
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const columns='id,owner_id,departure_airport,destination_airport,departure_at,departure_timezone,departure_local_date,aircraft_description,pilot_places,visibility,status,flight_aircraft_photos(flight_id)';
const criteriaKeys:readonly string[]=flightFilterFields;
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value)&&[Object.prototype,null].includes(Object.getPrototypeOf(value));
const unavailable=()=>new Error('Flight feed unavailable.');
/** PostgreSQL has microseconds; never round a pagination boundary to JS milliseconds. */
function timestamp(value:unknown):string|null{
 if(typeof value!=='string')return null;
 const match=/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(?:Z|\+00:00)$/.exec(value);
 if(!match||!isFlightFeedDate(match[1])||Number(match[2])>23||Number(match[3])>59||Number(match[4])>59)return null;
 return `${match[1]}T${match[2]}:${match[3]}:${match[4]}.${(match[5]??'').padEnd(6,'0')}Z`;
}
function pageInput(raw:unknown,now:string):FlightFeedPage|null{
 if(!object(raw)||Object.keys(raw).some(key=>![...criteriaKeys,'pageSize','after','category'].includes(key)))return null;
 const category=readFlightBoardCategory(raw.category);
 const filters=normalizeFlightFeedCriteria(raw),pageSize=raw.pageSize===undefined?20:raw.pageSize;
 if(!category||!filters||typeof pageSize!=='number'||!Number.isInteger(pageSize)||pageSize<1||pageSize>50)return null;
 let after:Position|null=null;
 if(raw.after!==undefined&&raw.after!==null){
  if(typeof raw.after!=='string'||raw.after.length>2048)return null;
  let cursor:unknown;try{cursor=JSON.parse(raw.after);}catch{return null;}
  if(!object(cursor)||Object.keys(cursor).length!==(category==='all'?3:4)||readFlightBoardCategory(cursor.category)!==category||!object(cursor.criteria)||Object.keys(cursor.criteria).some(key=>!criteriaKeys.includes(key)))return null;
  const cursorCriteria=normalizeFlightFeedCriteria(cursor.criteria),departureAt=timestamp(cursor.departureAt);
  if(!cursorCriteria||JSON.stringify(cursorCriteria)!==JSON.stringify(filters)||!departureAt||typeof cursor.id!=='string'||!uuid.test(cursor.id))return null;
  after={departureAt,id:cursor.id.toLowerCase()};
 }
 return {criteria:filters,after,pageSize,now,...(category==='all'?{}:{category})};
}
const position=(row:Pick<FeedFlight,'departure_at'|'id'>):Position=>({departureAt:row.departure_at,id:row.id});
const compare=(a:Position,b:Position)=>a.departureAt===b.departureAt?a.id.localeCompare(b.id):a.departureAt<b.departureAt?-1:1;
function project(raw:unknown,page:FlightFeedPage,viewer:string):FeedFlight{
 if(!object(raw))throw unavailable();
 const instant=timestamp(raw.departure_at);
 const past=page.category==='past';
 const validStatus=raw.status==='open'||past&&(raw.status==='cancelled'||raw.status==='completed');
 if(!instant||!validStatus||(past?instant>page.now:instant<=page.now)||typeof raw.id!=='string'||!uuid.test(raw.id)||typeof raw.owner_id!=='string'||!uuid.test(raw.owner_id)
  ||typeof raw.departure_airport!=='string'||typeof raw.destination_airport!=='string'||normalizeAirportIdentifier(raw.departure_airport)!==raw.departure_airport||normalizeAirportIdentifier(raw.destination_airport)!==raw.destination_airport
  ||typeof raw.departure_timezone!=='string'||!isFlightFeedDate(raw.departure_local_date)||(raw.visibility!=='NETWORK'&&raw.visibility!=='PRIVATE')
  ||typeof raw.aircraft_description!=='string'||!raw.aircraft_description.isWellFormed()||raw.aircraft_description.includes('\u0000')||raw.aircraft_description.trim()!==raw.aircraft_description||!raw.aircraft_description||[...raw.aircraft_description].length>500
  ||typeof raw.pilot_places!=='number'||!Number.isInteger(raw.pilot_places)||raw.pilot_places<1||raw.pilot_places>2147483647)throw unavailable();
 // Validate the database-derived calendar date without truncating cursor precision.
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:raw.departure_timezone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(instant)).map(p=>[p.type,p.value]));
 if(`${parts.year.padStart(4,'0')}-${parts.month}-${parts.day}`!==raw.departure_local_date)throw unavailable();
 const c=page.criteria;
 if(c.departureAirport&&raw.departure_airport!==c.departureAirport||c.destinationAirport&&raw.destination_airport!==c.destinationAirport||c.dateFrom&&raw.departure_local_date<c.dateFrom||c.dateTo&&raw.departure_local_date>c.dateTo)throw unavailable();
 const isOwn=raw.owner_id.toLowerCase()===viewer;
 const activity=Array.isArray(raw.activity)?raw.activity:[];
 if(page.category==='posted'&&!isOwn
  ||page.category==='pending'&&!activity.some(row=>object(row)&&row.status==='pending')
  ||page.category==='invited'&&(raw.visibility!=='PRIVATE'||isOwn||!activity.some(row=>object(row)&&row.user_id===viewer))
  ||(page.category==='joined'||past&&!isOwn)&&!activity.some(row=>object(row)&&row.requester_id===viewer&&row.status==='accepted'))throw unavailable();
 const flightId=raw.id.toLowerCase();
 return {id:flightId,owner_id:raw.owner_id.toLowerCase(),isOwn,
  ...(hasAircraftPhoto(raw.flight_aircraft_photos,flightId)?{photoAvailable:true}:{}),
  ...(page.category==='pending'?{pendingDirection:isOwn?'received':'sent'}:{}),
  ...(past&&(raw.status==='cancelled'||raw.status==='completed')?{historicalStatus:raw.status}:{}),
 departure_airport:raw.departure_airport,destination_airport:raw.destination_airport,departure_at:instant,departure_timezone:raw.departure_timezone,departure_local_date:raw.departure_local_date,aircraft_description:raw.aircraft_description,pilot_places:raw.pilot_places,visibility:raw.visibility};
}
/** Ordinary session credentials preserve flight RLS. Personal views use the same flight and participant RLS policies. */
export function createFlightFeedPorts():FlightFeedPorts{
 return {access:async()=>(await import('../auth/access.ts')).getAccess(),now:()=>Date.now(),
 async readAvailability(ids){
  const {flightMutationClient}=await import('./client.ts');
  const client=await flightMutationClient();
  const result=await client.rpc('get_flight_board_availability',{p_flight_ids:ids}).retry(false);
  if(result.error)throw unavailable();
  return result.data;
 },
 async readPage(page,viewer){
  // Reuse the existing five-second request/body deadline and no-store transport.
  const {flightMutationClient}=await import('./client.ts');
  const client=await flightMutationClient();
  const {criteria,category}=page;
  const past=category==='past';
  const activity={
   joined:',activity:flight_requests!inner(requester_id,status)',
   invited:',activity:flight_recipients!inner(user_id)',
   pending:',activity:flight_requests!inner(status)',
   past:',activity:flight_requests(requester_id,status)',
  } as const;
  const projection=category&&category!=='posted'?columns+activity[category]:columns;
  const match=(options?:{count:'exact';head?:boolean})=>{
   let filtered=client.from('flights').select(projection,options);
   filtered=past?filtered.lte('departure_at',page.now):filtered.eq('status','open').gt('departure_at',page.now);
   if(category==='posted')filtered=filtered.eq('owner_id',viewer);
   if(category==='joined'||past)filtered=filtered.eq('activity.requester_id',viewer).eq('activity.status','accepted');
   if(past)filtered=filtered.or(`owner_id.eq.${viewer},activity.not.is.null`);
   if(category==='invited')filtered=filtered.eq('visibility','PRIVATE').neq('owner_id',viewer).eq('activity.user_id',viewer);
   // Request RLS exposes incoming requests to the owner and only the viewer's own request otherwise.
   if(category==='pending')filtered=filtered.eq('activity.status','pending');
   if(criteria.departureAirport)filtered=filtered.eq('departure_airport',criteria.departureAirport);
   if(criteria.destinationAirport)filtered=filtered.eq('destination_airport',criteria.destinationAirport);
   if(criteria.dateFrom)filtered=filtered.gte('departure_local_date',criteria.dateFrom);
   if(criteria.dateTo)filtered=filtered.lte('departure_local_date',criteria.dateTo);
   return filtered;
  };
  let query=match(page.after?undefined:{count:'exact'})
   .order('departure_at',{ascending:!past}).order('id',{ascending:!past}).limit(page.pageSize+1);
  if(!page.after){
   const result=await query.retry(false);
   if(result.error)throw unavailable();
   return {rows:result.data,totalMatches:result.count};
  }
  // The cursor limits rows only. The count uses the same criteria, time and session.
  const comparison=past?'lt':'gt';
  query=query.or(`departure_at.${comparison}.${page.after.departureAt},and(departure_at.eq.${page.after.departureAt},id.${comparison}.${page.after.id})`);
  const [result,total]=await Promise.all([
   query.retry(false),
   match({count:'exact',head:true}).retry(false),
  ]);
  if(result.error||total.error)throw unavailable();
  return {rows:result.data,totalMatches:total.count};
 }};
}
/** Fresh membership on both sides of every read; a cursor conveys no access grant. */
export async function listUpcomingFlights(input:unknown={},ports:FlightFeedPorts=createFlightFeedPorts()):Promise<FlightFeedResult>{
 try{
  const before=await ports.access();if(before.status!=='authorized')return {status:before.status};
  const now=timestamp(new Date(ports.now()).toISOString());if(!now)throw unavailable();
  const page=pageInput(input,now);if(!page)return {status:'invalid'};
  const {rows:data,totalMatches}=await ports.readPage(page,before.member.userId);
  if(!Array.isArray(data)||data.length>page.pageSize+1||typeof totalMatches!=='number'
    ||!Number.isSafeInteger(totalMatches)||totalMatches<data.length
    ||(!page.after&&data.length!==Math.min(totalMatches,page.pageSize+1)))throw unavailable();
  const rows=data.map(row=>project(row,page,before.member.userId));let previous=page.after;
  for(const row of rows){const current=position(row);if(previous&&compare(current,previous)*(page.category==='past'?-1:1)<=0)throw unavailable();previous=current;}
  const visible=rows.slice(0,page.pageSize);
  const availability=page.category==='past'||visible.length===0
   ?null:await ports.readAvailability(visible.map(row=>row.id)).catch(()=>null);
  if(Array.isArray(availability)){
   const counts=new Map<string,unknown>();
   for(const value of availability){
    if(object(value)&&typeof value.flight_id==='string'){
     counts.set(value.flight_id,counts.has(value.flight_id)?null:value.remaining_places);
    }
   }
   for(const row of visible){
    const count=counts.get(row.id);
    if(typeof count==='number'&&Number.isInteger(count)&&count>=0&&count<=row.pilot_places)row.remainingPlaces=count;
   }
  }
  const after=await ports.access();if(after.status!=='authorized')return {status:after.status};
  if(before.member.userId!==after.member.userId)return {status:'forbidden'};
  return {status:'authorized',totalMatches,rows:visible,nextCursor:rows.length>page.pageSize?JSON.stringify({...position(visible[visible.length-1]),criteria:page.criteria,...(page.category?{category:page.category}:{})}):null};
 }catch{return {status:'unavailable'};}
}
