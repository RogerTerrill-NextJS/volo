'use client';
import {useEffect,useRef,useState,type KeyboardEvent} from 'react';
import {calendarKeyDate,calendarWeeks,shiftCalendarMonth} from '../../../../../lib/flights/calendar';
import {isFlightFeedDate} from '../../../../../lib/flights/feed-criteria';

const weekdayNames=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const monthName=new Intl.DateTimeFormat('en-US',{month:'long',year:'numeric',timeZone:'UTC'});
const dateName=new Intl.DateTimeFormat('en-US',{dateStyle:'full',timeZone:'UTC'});
const formatDate=(formatter:Intl.DateTimeFormat,value:string)=>formatter.format(new Date(value+'T00:00:00Z'));
const buttonClass='inline-flex min-h-11 items-center justify-center rounded-lg border border-zinc-300 px-3 font-medium hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-40';
const currentDate=(zone:string)=>{
 const now=new Date();
 try{
  const parts=new Intl.DateTimeFormat('en-US',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:zone||undefined}).formatToParts(now);
  const part=(type:string)=>parts.find(value=>value.type===type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
 }catch{return now.toISOString().slice(0,10);}
};

export default function FlightDateInput({id,name,defaultValue='',className,label,required,readOnly,invalid,describedBy,onDateSelected}:{
 id:string;name?:string;defaultValue?:string;className:string;label:string;
 required?:boolean;readOnly?:boolean;invalid?:boolean;describedBy?:string;onDateSelected?:()=>void;
}){
 const [value,setValue]=useState(defaultValue);
 const [active,setActive]=useState<string|null>(null);
 const input=useRef<HTMLInputElement>(null),dialog=useRef<HTMLDialogElement>(null),trigger=useRef<HTMLButtonElement>(null);
 const focusDay=useRef(false);
 useEffect(()=>{
  if(!active||!dialog.current)return;
  if(!dialog.current.open)dialog.current.showModal();
  if(focusDay.current)dialog.current.querySelector<HTMLButtonElement>('[data-active-date]')?.focus();
 },[active]);

 function close(){
  dialog.current?.close();
  setActive(null);
  trigger.current?.focus();
 }
 function move(event:KeyboardEvent<HTMLButtonElement>,date:string){
  const next=calendarKeyDate(date,event.key,event.shiftKey);
  if(next===null)return;
  event.preventDefault();
  focusDay.current=true;
  setActive(next);
 }
 return <div className="min-w-0 space-y-2">
  <input ref={input} id={id} name={name} type="date" defaultValue={defaultValue} onInput={event=>setValue(event.currentTarget.value)}
   required={required} readOnly={readOnly} autoComplete="off" aria-invalid={invalid||undefined}
   aria-describedby={describedBy} className={className}/>
  {!readOnly&&<>
   <button ref={trigger} type="button" aria-haspopup="dialog" aria-controls={`${id}-calendar`} className={buttonClass}
    aria-label={isFlightFeedDate(value)?`${label}, ${formatDate(dateName,value)} selected`:undefined}
    onClick={event=>{
     const zone=event.currentTarget.form?.querySelector<HTMLInputElement>('[name="departure_timezone"]')?.value??'';
     const entered=input.current?.value??'';
     setValue(entered);
     focusDay.current=true;
     setActive(isFlightFeedDate(entered)?entered:currentDate(zone));
    }}>{label}</button>
   <dialog id={`${id}-calendar`} ref={dialog} aria-label={label} onCancel={event=>{event.preventDefault();close();}}
    className="fixed inset-0 m-auto max-h-[calc(100dvh_-_1rem)] w-[calc(100%_-_1rem)] max-w-sm overflow-auto rounded-2xl border border-zinc-300 bg-white p-3 shadow-xl backdrop:bg-zinc-950/45 sm:p-4">
    {active&&<>
     <div className="flex items-center justify-between gap-2">
      <button type="button" aria-label="Previous month" disabled={active.startsWith('0001-01')} className={buttonClass}
       onClick={()=>{focusDay.current=false;setActive(shiftCalendarMonth(active,-1));}}>‹</button>
      <h2 id={`${id}-month`} aria-live="polite" className="text-center text-lg font-semibold">{formatDate(monthName,active)}</h2>
      <button type="button" aria-label="Next month" disabled={active.startsWith('9999-12')} className={buttonClass}
       onClick={()=>{focusDay.current=false;setActive(shiftCalendarMonth(active,1));}}>›</button>
     </div>
     <table role="grid" aria-labelledby={`${id}-month`} className="mt-2 w-full table-fixed border-separate text-center">
      <thead><tr>{weekdayNames.map(name=><th key={name} scope="col" abbr={name} className="py-2 text-xs font-medium text-zinc-700">{name.slice(0,2)}</th>)}</tr></thead>
      <tbody>{calendarWeeks(active).map((week,index)=><tr key={index}>
       {week.map((date,weekday)=>date===null?<td key={weekday}/>:<td key={weekday} aria-selected={date===value}>
        <button type="button" tabIndex={date===active?0:-1} data-active-date={date===active?true:undefined}
         aria-label={formatDate(dateName,date)} onKeyDown={event=>move(event,date)}
         onClick={()=>{
          if(input.current)input.current.value=date;
          setValue(date);
          if(date!==value)onDateSelected?.();
          close();
         }}
         className={`min-h-11 w-full rounded-lg text-sm font-medium tabular-nums focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-700 ${date===value?'bg-sky-800 text-white':'text-zinc-900 hover:bg-zinc-100'}`}>
         {Number(date.slice(-2))}
        </button>
       </td>)}
      </tr>)}</tbody>
     </table>
     <div className="mt-3 flex justify-end"><button type="button" onClick={close} className={buttonClass}>Cancel</button></div>
    </>}
   </dialog>
  </>}
 </div>;
}
