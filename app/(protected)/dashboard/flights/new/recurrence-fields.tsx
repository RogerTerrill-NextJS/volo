'use client';
import {useState} from 'react';
import {generateFlightDates,maxFlightOccurrences,resolveFlightDates,type FlightPattern} from '../../../../../lib/flights/recurrence';
import FlightDateInput from './flight-date-input';

const patterns:Record<FlightPattern,string>={
 daily:'Daily',weekly:'Weekly',biweekly:'Every two weeks',monthly:'Monthly on the starting day',
 'monthly-day':'A specific day of the month','monthly-weekday':'A specific weekday of the month',custom:'Custom dates',
};
const weekdays=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const ordinals=['First','Second','Third','Fourth','Fifth'];
const control='rounded-lg border border-zinc-300 bg-transparent px-3 py-2';
export type ScheduleReview={dates:string[];skipped:string[];time:string;zone:string;basis:string};
export const departureBasisFields=['departure_local_date','departure_local_time','departure_timezone','departure_occurrence'];
export const departureBasis=(form:FormData)=>JSON.stringify(departureBasisFields.map(field=>form.get(field)));

export default function RecurrenceFields({enabled,setEnabled,review,setReview,error}:{
 enabled:boolean;setEnabled:(enabled:boolean)=>void;review:ScheduleReview|null;
 setReview:(review:ScheduleReview|null)=>void;error?:string;
}){
 const [pattern,setPattern]=useState<FlightPattern>('weekly');
 const [endMode,setEndMode]=useState<'count'|'date'>('count');
 const [message,setMessage]=useState('');
 function preview(form:HTMLFormElement|null){
  if(!form)return;
  const parts=new FormData(form);
  const read=(key:string)=>String(parts.get(key)??'');
  const setting=(id:string)=>form.querySelector<HTMLInputElement|HTMLTextAreaElement|HTMLSelectElement>(`#${id}`)?.value??'';
  const start=read('departure_local_date');
  const zone=read('departure_timezone');
  const time=read('departure_local_time');
  const result=generateFlightDates({start,pattern,
   ...(pattern==='custom'?{custom:setting('custom_dates').trim().split(/[\s,]+/).filter(Boolean)}:
    endMode==='date'?{end:setting('schedule_end')}:{count:Number(setting('schedule_count'))}),
   day:Number(setting('schedule_day')),weekday:Number(setting('schedule_weekday')),ordinal:Number(setting('schedule_ordinal')),
  });
  if('error' in result){setReview(null);setMessage(result.error);return;}
  const resolved=resolveFlightDates(result.dates,time,zone,read('departure_occurrence'));
  if('error' in resolved){setReview(null);setMessage(resolved.error);return;}
  setMessage('');
  setReview({...result,time,zone,basis:departureBasis(parts)});
 }
 return <fieldset id="flight-series_dates" tabIndex={-1} className="space-y-4 rounded-xl border border-zinc-200 p-4"
  onInput={()=>{setReview(null);setMessage('');}}>
  <legend className="px-1 text-sm font-medium">Repeat this flight</legend>
  <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={enabled}
   onChange={event=>setEnabled(event.currentTarget.checked)}/>Schedule multiple departures</label>
  {enabled&&<>
   <p className="text-sm text-zinc-600">Each date becomes its own flight with separate requests and availability.</p>
   <label className="grid gap-1"><span>Repeat</span><select className={control} value={pattern}
    onChange={event=>setPattern(event.currentTarget.value as FlightPattern)}>
    {Object.entries(patterns).map(([value,label])=><option key={value} value={value}>{label}</option>)}
   </select></label>
   {pattern==='monthly-day'&&<label className="grid gap-1">Day of the month<input className={control} id="schedule_day" type="number" min={1} max={31} defaultValue={1}/></label>}
   {pattern==='monthly-weekday'&&<div className="grid gap-3 sm:grid-cols-2">
    <label className="grid gap-1">Week of the month<select className={control} id="schedule_ordinal">
     {ordinals.map((label,i)=><option key={label} value={i+1}>{label}</option>)}
    </select></label>
    <label className="grid gap-1">Weekday<select className={control} id="schedule_weekday">
     {weekdays.map((label,i)=><option key={label} value={i}>{label}</option>)}
    </select></label>
   </div>}
   {pattern==='custom'?<label className="grid gap-1">Dates (YYYY-MM-DD, one per line)
    <textarea className={control} id="custom_dates" rows={4} maxLength={1024}/>
   </label>:<>
    <label className="grid gap-1">End after<select className={control} value={endMode}
     onChange={event=>setEndMode(event.currentTarget.value as 'count'|'date')}>
     <option value="count">A number of flights</option><option value="date">An end date</option>
    </select></label>
    {endMode==='date'?<div className="grid gap-1"><label htmlFor="schedule_end">End date</label>
     <FlightDateInput className={`${control} w-full`} id="schedule_end" label="Choose end date"
      onDateSelected={()=>{setReview(null);setMessage('');}}/></div>
     :<label className="grid gap-1">Number of flights<input className={control} type="number" id="schedule_count" min={1} max={maxFlightOccurrences} defaultValue={4}/></label>}
   </>}
   <button type="button" onClick={event=>preview(event.currentTarget.form)}
    className="min-h-11 rounded-lg border border-zinc-300 px-3 py-2 font-medium">Review departure dates</button>
   {(message||error)&&<p role="alert" className="text-sm text-red-700">{message||error}</p>}
   {review&&<div role="status" className="space-y-2">
    <p className="font-medium">{review.dates.length} {review.dates.length===1?'departure':'departures'} at {review.time} ({review.zone})</p>
    <ol className="list-decimal space-y-1 pl-6">{review.dates.map(date=><li key={date}><time dateTime={date}>{date}</time></li>)}</ol>
    {review.skipped.length>0&&<p className="text-sm">No matching calendar date in {review.skipped.join(', ')}. These months are skipped.</p>}
   </div>}
  </>}
 </fieldset>;
}
