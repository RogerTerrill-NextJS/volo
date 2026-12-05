import type {Metadata} from 'next';
import Link from '../../../_components/progress-link';
import {redirect} from 'next/navigation';
import {Suspense} from 'react';
import {getPageAccess} from '../../../../lib/auth/page-access';
import {listUpcomingFlights} from '../../../../lib/flights/feed-query';
import {flightBoardCategories,type FlightBoardCategory} from '../../../../lib/flights/feed-criteria';
import {readFlightFeedSearch,flightFeedHref} from '../../../../lib/flights/feed-view';
import AppShell from '../../_components/app-shell';
import AccessState from '../../_components/access-state';
import FlightCard from './flight-card';
import FlightFilters from './flight-filters';

export const metadata:Metadata={title:'Flight Board | Volo',robots:{index:false,follow:false}};
const linkClass='inline-flex min-h-11 items-center rounded-lg px-3 py-2 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-4';
const categoryOptions=Object.keys(flightBoardCategories) as FlightBoardCategory[];
const emptyCategory:Record<FlightBoardCategory,string>={
 all:'No flights on the board yet',
 posted:'You have no upcoming flights posted',
 joined:'You have no upcoming flights you’ve joined',
 invited:'You have no upcoming flight invitations',
 pending:'You have no pending requests for upcoming flights',
 past:'You have no past flights you posted or joined',
};
function FeedLoading(){return <div role="status" aria-live="polite" aria-busy="true" className="space-y-4"><p>Loading Flight Board…</p><div aria-hidden="true" className="grid gap-6 sm:grid-cols-2">{[0,1].map(key=><div key={key} className="h-64 rounded-2xl border border-zinc-200 bg-zinc-50"/>)}</div></div>;}
async function FlightListing({search}:{search:ReturnType<typeof readFlightFeedSearch>}){
 const result=await listUpcomingFlights(search.input);
 const category=search.category??'all';
 const firstPage=flightFeedHref(search.criteria??{},undefined,category),after=search.input.after;
 if(result.status!=='authorized'){
 if(result.status==='unauthenticated')redirect('/login?reason=authentication-required');
 if(result.status==='forbidden')return <section role="alert" className="space-y-3"><h2 className="text-xl font-semibold">Access denied</h2><p>Your account does not currently have access to this workspace.</p></section>;
 if(result.status==='invalid')return <section role="alert" aria-labelledby="flight-state-heading" className="space-y-3">
  <h2 id="flight-state-heading" className="text-xl font-semibold">Check your flight filters or page link</h2>
  <p>Use airport identifiers of 2–8 letters or numbers and a valid date range with the start on or before the end. Choose a valid category and enter one value per filter.</p>
  <Link href={firstPage} prefetch={false} className={linkClass}>Back to first page</Link>
 </section>;
 return <section role="alert" aria-labelledby="flight-state-heading" className="space-y-3">
  <h2 id="flight-state-heading" className="text-xl font-semibold">Flights temporarily unavailable</h2>
  <p>We could not load the flights. Please try again.</p>
  <a href={flightFeedHref(search.criteria??{},typeof after==='string'&&after.length<=2048?after:undefined,category)} className={linkClass}>Try again</a>
 </section>;
 }
 const appliedCount=Object.keys(search.criteria??{}).length;
 return <section aria-label="Flight Board results" className="space-y-6">
  <div role="status" className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
   {appliedCount>0&&<span className="rounded-full bg-sky-100 px-3 py-1 font-medium text-sky-900">{appliedCount} {appliedCount===1?'active filter':'active filters'}</span>}
   <p className="font-medium">{result.totalMatches} {result.totalMatches===1?'flight':'flights'} {appliedCount>0?(result.totalMatches===1?'matches your filters':'match your filters'):category==='all'?'on the board':'in this category'}</p>
  </div>
  {result.rows.length===0?<div className="space-y-3 rounded-2xl border border-zinc-200 p-6">
   <h2 className="text-xl font-semibold">{after?'No more flights on this page':appliedCount?'No flights match these filters':emptyCategory[category]}</h2>
   {(after||appliedCount>0||category==='all')&&<p className="text-zinc-600">{after?'Flights may have changed since this link was created. Return to the first page to browse again.':appliedCount?'Try different airports or dates, or clear the filters.':'Flights you can see will appear here when they are posted.'}</p>}
  </div>:<>
   <p className="text-sm text-zinc-600">{category==='past'?'Most recent departures first':'Earliest departures first'}</p>
   <ul aria-label="Flights on the board" className="grid gap-6 sm:grid-cols-2">{result.rows.map(flight=><FlightCard key={flight.id} flight={flight} showAudience={category!=='past'}/>)}</ul>
  </>}
  {(after||result.nextCursor)&&<nav aria-label="Flight pages" className="flex flex-wrap items-center justify-between gap-3">
   {after&&<Link href={firstPage} prefetch={false} className={linkClass}>Back to first page</Link>}
   {result.nextCursor&&<Link href={flightFeedHref(search.criteria??{},result.nextCursor,category)} prefetch={false} className={`${linkClass} ml-auto`}>Next page <span aria-hidden="true" className="ml-2">→</span></Link>}
  </nav>}
 </section>;
}
export default async function FlightsPage({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
 const access=await getPageAccess();
 if(access.status!=='authorized')return <AccessState status={access.status} retryHref="/dashboard/flights"/>;
 const search=readFlightFeedSearch(await searchParams);
 const searchKey=JSON.stringify(search.input);
 const category=search.category??'all';
 return <AppShell isAdmin={access.member.role==='admin'}>
  <header className="max-w-xl space-y-3">
   <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Flight Board</h1>
   <p className="text-zinc-600">Browse network flights and private flights shared with you. Departure times use each flight’s local timezone.</p>
   <Link href="/dashboard/flights/new" prefetch={false} className={linkClass}>Post a flight</Link>
  </header>
  <nav aria-label="Flight categories" className="flex flex-wrap gap-2">
   {categoryOptions.map(option=><Link key={option} href={flightFeedHref(search.criteria??{},undefined,option)} prefetch={false}
    aria-current={search.category===option?'page':undefined}
    className={`inline-flex min-h-11 items-center rounded-lg px-3 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-4 ${search.category===option?'bg-sky-800 text-white':'bg-zinc-100 text-zinc-900 hover:bg-zinc-200'}`}>
    {flightBoardCategories[option]}
   </Link>)}
  </nav>
  {category==='pending'&&<p className="max-w-2xl text-sm text-zinc-700"><strong>Sent</strong> requests are waiting for the posting pilot. <strong>Received</strong> requests are waiting for you.</p>}
  <FlightFilters category={category} clearHref={flightFeedHref({},undefined,category)} key={`filters:${searchKey}`} values={search.values} criteria={search.criteria}/>
  <p className="max-w-2xl text-sm text-zinc-600">Cards show the posted joining-pilot capacity. Remaining availability is not shown yet.</p>
  <Suspense key={`results:${searchKey}`} fallback={<FeedLoading/>}><FlightListing search={search}/></Suspense>
 </AppShell>;
}
