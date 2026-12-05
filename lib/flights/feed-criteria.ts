import {normalizeAirportIdentifier} from '../validation/airport.ts';

export type FlightFeedCriteria={departureAirport?:string;destinationAirport?:string;dateFrom?:string;dateTo?:string};
export const flightFilterFields=['departureAirport','destinationAirport','dateFrom','dateTo'] as const;
export type FlightFilterValues=Record<typeof flightFilterFields[number],string>;

export function isFlightFeedDate(value:unknown):value is string{
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||value.startsWith('0000'))return false;
 const instant=new Date(value+'T00:00:00Z');
 return Number.isFinite(instant.getTime())&&instant.toISOString().slice(0,10)===value;
}
export function normalizeFlightFeedCriteria(input:Record<string,unknown>):FlightFeedCriteria|null{
 const result:FlightFeedCriteria={};
 for(const key of flightFilterFields){
  const raw=input[key];if(raw===undefined)continue;
  if(typeof raw!=='string'||!raw.isWellFormed()||raw.includes('\u0000'))return null;
  if(!raw.trim())continue;
  if(key==='departureAirport'||key==='destinationAirport'){
   const value=normalizeAirportIdentifier(raw);if(!value)return null;result[key]=value;
  }else{const value=raw.trim();if(!isFlightFeedDate(value))return null;result[key]=value;}
 }
 if(result.dateFrom&&result.dateTo&&result.dateFrom>result.dateTo)return null;
 return result;
}

export function hasUnappliedFlightFilters(draft:Partial<FlightFilterValues>,applied:FlightFeedCriteria|null):boolean{
 const criteria=normalizeFlightFeedCriteria(draft);
 return criteria===null||flightFilterFields.some(field=>criteria[field]!==applied?.[field]);
}

export const flightBoardCategories={
 all:'All Flights',
 posted:'My Posted Flights',
 joined:'Flights I Have Joined',
 invited:'Flights I Have Been Invited To',
 pending:'Pending Requests',
 past:'Past Flights',
} as const;
export type FlightBoardCategory=keyof typeof flightBoardCategories;

export function readFlightBoardCategory(value:unknown):FlightBoardCategory|null{
 if(value===undefined)return 'all';
 return typeof value==='string'&&Object.hasOwn(flightBoardCategories,value)?value as FlightBoardCategory:null;
}
