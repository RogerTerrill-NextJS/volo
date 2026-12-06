import Link from '../../../_components/progress-link';
import type {FeedFlight} from '../../../../lib/flights/feed-query';
import {formatFlightBoardDeparture} from '../../../../lib/flights/feed-view';
import FlightAircraft from './flight-aircraft';

export default function FlightCard({flight,past}:{flight:FeedFlight;past:boolean}){
 const departure=formatFlightBoardDeparture(flight.departure_at,flight.departure_timezone);
 return <li className="min-w-0 rounded-2xl border border-zinc-200 bg-white p-5 sm:p-6">
  <article aria-labelledby={`flight-${flight.id}`} className="space-y-5 [overflow-wrap:anywhere]">
   <header className="space-y-3">
    <div className="flex flex-wrap items-center gap-2"><p className="w-fit rounded-full bg-zinc-100 px-3 py-1 text-sm font-medium">{flight.visibility==='PRIVATE'?'Private':'Network'}</p>{flight.isOwn&&<span className="w-fit rounded-full border border-zinc-400 px-3 py-1 text-sm font-semibold">Your flight</span>}
     {flight.pendingDirection&&<span className="w-fit rounded-full bg-sky-100 px-3 py-1 text-sm font-medium text-sky-900">{flight.pendingDirection==='sent'?'Sent':'Received'}</span>}
     {flight.historicalStatus&&<span className="w-fit rounded-full bg-zinc-100 px-3 py-1 text-sm font-medium">{flight.historicalStatus==='cancelled'?'Cancelled':'Completed'}</span>}
    </div>
    <h2 id={`flight-${flight.id}`} className="text-xl font-semibold tracking-tight"><Link href={`/dashboard/flights/${flight.id}`} prefetch={false} className="inline-flex min-h-11 flex-wrap items-center underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-4"><span className="sr-only">From </span>{flight.departure_airport}<span aria-hidden="true"> → </span><span className="sr-only"> to </span>{flight.destination_airport}</Link></h2>
   </header>
   <dl className="space-y-4">
    <div className="rounded-lg bg-sky-50 px-4 py-3 text-sky-950">
     <dt className="text-sm font-medium">Local departure</dt>
     <dd className="mt-1">
      {departure?<time dateTime={flight.departure_at} className="block">
       <span className="block text-sm font-semibold uppercase tracking-wide">{departure.date}</span>{' '}
       <span className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="text-xl font-semibold tabular-nums">{departure.time}</span>{' '}
        <span className="text-sm">{departure.zone}</span>
       </span>
      </time>:<span>Departure time unavailable</span>}
     </dd>
    </div>
    <FlightAircraft flight={flight}/>
    <div>
     <dt className="text-sm text-zinc-600">{past?'Joining-pilot capacity':'Joining-pilot availability'}</dt>
     <dd className="mt-1 font-medium" aria-live={past?undefined:'polite'}>
      {past?`${flight.pilot_places} ${flight.pilot_places===1?'place':'places'}, excluding the posting pilot`
       :flight.remainingPlaces===undefined?'Availability unavailable'
       :flight.remainingPlaces===0?'Full'
       :`${flight.remainingPlaces} ${flight.remainingPlaces===1?'space':'spaces'} available`}
     </dd>
    </div>
   </dl>
   {flight.isOwn&&!past&&<Link href={`/dashboard/flights/${flight.id}/edit`} prefetch={false}
    className="inline-flex min-h-11 items-center rounded-lg border border-zinc-300 px-3 font-medium focus-visible:outline-2 focus-visible:outline-offset-2">Edit flight</Link>}
   {!past&&<p className="text-sm text-zinc-600">{flight.visibility==='PRIVATE'?'Visible to the posting pilot and selected pilots.':'Visible to all active Volo members.'}</p>}
  </article>
 </li>;
}
