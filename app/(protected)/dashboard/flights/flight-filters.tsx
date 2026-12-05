'use client';

import Form from 'next/form';
import {useState} from 'react';
import {hasUnappliedFlightFilters,type FlightBoardCategory,type FlightFeedCriteria,type FlightFilterValues} from '../../../../lib/flights/feed-criteria';

const inputClass='min-h-11 w-full min-w-0 rounded-lg border border-zinc-400 bg-transparent px-3 py-2 focus-visible:outline-2 focus-visible:outline-offset-4';
const buttonClass='min-h-11 rounded-lg px-4 py-2 font-medium focus-visible:outline-2 focus-visible:outline-offset-4';

export default function FlightFilters({values,criteria,category,clearHref}:{values:FlightFilterValues;criteria:FlightFeedCriteria|null;category:FlightBoardCategory;clearHref:string}){
 const [draft,setDraft]=useState(values);
 const unapplied=hasUnappliedFlightFilters(draft,criteria);
 const active=Object.keys(criteria??{}).length>0;
 return <Form action="/dashboard/flights" prefetch={false} className="space-y-4">
   {category!=='all'&&<input type="hidden" name="category" value={category}/>}
   <fieldset className="grid min-w-0 gap-4 sm:grid-cols-2" aria-describedby="flight-filter-help">
    <legend className="mb-3 text-lg font-semibold">Filter flights</legend>
    {([['departureAirport','Departure airport'],['destinationAirport','Destination airport'],['dateFrom','Departure date from'],['dateTo','Departure date through']] as const).map(([field,label])=><div key={field} className="min-w-0 space-y-2">
     <label htmlFor={`feed-${field}`} className="block text-sm font-medium">{label}</label>
     <input id={`feed-${field}`} name={field} type={field.endsWith('Airport')?'text':'date'} maxLength={field.endsWith('Airport')?32:undefined} autoCapitalize={field.endsWith('Airport')?'characters':undefined} autoComplete="off" value={draft[field]} onChange={event=>setDraft({...draft,[field]:event.currentTarget.value})} className={`${inputClass} scheme-light`}/>
    </div>)}
   </fieldset>
   <p id="flight-filter-help" className="text-sm text-zinc-600">Match exact airport identifiers and every populated filter. Dates include both endpoints in each flight’s departure timezone.</p>
   <div className="flex flex-wrap gap-3">
    <button type="submit" className={`${buttonClass} ${unapplied?'bg-sky-800 text-white':'bg-zinc-100 text-zinc-900 ring-1 ring-inset ring-zinc-400'}`}>Apply filters</button>
    {/* A document navigation also clears unapplied drafts on the already-unfiltered URL. */}
    <a href={clearHref} className={`${buttonClass} inline-flex items-center underline underline-offset-4 ${active?'bg-sky-100 text-sky-900':'text-zinc-700'}`}>Clear filters</a>
   </div>
   <div role="status" className="text-sm font-medium text-sky-900">{unapplied?'You have unapplied filter changes.':''}</div>
 </Form>;
}
