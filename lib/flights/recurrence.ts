import {isFlightFeedDate} from './feed-criteria.ts';
import {resolveDeparture} from './time.ts';

export const maxFlightOccurrences=52;
export type FlightPattern='daily'|'weekly'|'biweekly'|'monthly'|'monthly-day'|'monthly-weekday'|'custom';
export type FlightRecurrence={start:string;pattern:FlightPattern;end?:string;count?:number;day?:number;weekday?:number;ordinal?:number;custom?:string[]};
type DatePreview={dates:string[];skipped:string[]};
type ErrorResult={error:string};
const range=(value:number|undefined,min:number,max:number):value is number=>
 typeof value==='number'&&Number.isInteger(value)&&value>=min&&value<=max;
const tooMany={error:`Schedule up to ${maxFlightOccurrences} flights at a time.`};
const daySteps={daily:1,weekly:7,biweekly:14} as const;
const calendarDate=(date:Date)=>date.toISOString().slice(0,10);

export function generateFlightDates(input:FlightRecurrence):DatePreview|ErrorResult{
 const {start,pattern,end,count,day,weekday,ordinal,custom}=input;
 if(!isFlightFeedDate(start))return {error:'Choose a valid first departure date.'};
 if(pattern==='custom'){
  if(!custom?.length||custom.some(date=>!isFlightFeedDate(date)||date<start)||new Set(custom).size!==custom.length)
   return {error:'Enter unique custom dates on or after the first departure date.'};
  return custom.length>maxFlightOccurrences?tooMany:{dates:[...custom].sort(),skipped:[]};
 }
 if(end!==undefined?!isFlightFeedDate(end)||end<start||count!==undefined:!range(count,1,maxFlightOccurrences))
  return {error:'Choose an end date on or after the first departure date, or enter a valid number of flights.'};
 if(pattern==='monthly-day'&&!range(day,1,31))return {error:'Choose a day from 1 to 31.'};
 if(pattern==='monthly-weekday'&&(!range(weekday,0,6)||!range(ordinal,1,5)))
  return {error:'Choose a weekday and its position in the month.'};

 const step=pattern in daySteps?daySteps[pattern as keyof typeof daySteps]:undefined;
 const cursor=new Date(start+'T00:00:00Z');
 const requestedDay=pattern==='monthly-day'?day!:cursor.getUTCDate();
 if(!step)cursor.setUTCDate(1);
 const dates:string[]=[],skipped:string[]=[];
 while(cursor.getUTCFullYear()<=9999&&(!end||calendarDate(cursor)<=end)&&dates.length!==count){
  let date=calendarDate(cursor);
  if(step){
   cursor.setUTCDate(cursor.getUTCDate()+step);
  }else{
   const month=date.slice(0,7);
   const selectedDay=pattern==='monthly-weekday'?1+(weekday!-cursor.getUTCDay()+7)%7+7*(ordinal!-1):requestedDay;
   date=`${month}-${String(selectedDay).padStart(2,'0')}`;
   cursor.setUTCMonth(cursor.getUTCMonth()+1);
   if(!isFlightFeedDate(date)){skipped.push(month);continue;}
  }
  if(date>=start&&(!end||date<=end))dates.push(date);
  if(dates.length>maxFlightOccurrences)return tooMany;
 }
 if(!dates.length||count!==undefined&&dates.length!==count)return {error:'This schedule does not contain the requested dates.'};
 return {dates,skipped};
}

export function resolveFlightDates(dates:unknown,localTime:unknown,timeZone:unknown,occurrence:unknown,now=Date.now()):{departures:string[]}|ErrorResult{
 if(!Array.isArray(dates)||!dates.length||dates.length>maxFlightOccurrences||
  dates.some((date,i)=>!isFlightFeedDate(date)||i>0&&date<=dates[i-1]))
  return {error:'Review a valid list of unique departure dates before posting.'};
 const departures:string[]=[];
 for(const date of dates){
  const resolved=resolveDeparture({localDate:date,localTime,timeZone,occurrence});
  if(!resolved.ok){
   if(resolved.code==='nonexistent_time')return {error:`${date} has no departure at that local time. Change the time or adjust the dates.`};
   if(resolved.code==='ambiguous_time')return {error:`${date} has two departures at that local time. Choose the earlier or later occurrence.`};
   return {error:'Check the local departure time and timezone.'};
  }
  if(Date.parse(resolved.value.departure_at)<=now)return {error:`${date} must have a future departure.`};
  departures.push(resolved.value.departure_at);
 }
 return {departures};
}
