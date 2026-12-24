import type {Metadata} from 'next';
import {redirect} from 'next/navigation';
import {isReviewStatus,listPilotApplicationReviews,reviewStatuses} from '../../../../lib/auth/pilot-application-admin';
import {applicationStatusLabels} from '../../../../lib/auth/pilot-application';
import {memberAdminUuid} from '../../../../lib/auth/member-admin-validation';
import AccessState from '../../_components/access-state';
import AppShell from '../../_components/app-shell';

export const dynamic='force-dynamic';
export const metadata:Metadata={title:'Aviator applications | Volo',robots:{index:false,follow:false},referrer:'same-origin'};
const dateFormat=new Intl.DateTimeFormat('en-US',{dateStyle:'medium',timeStyle:'short',timeZone:'UTC'});

export default async function ApplicationReviewList({searchParams}:{searchParams:Promise<{status?:string|string[];after?:string|string[]}>}){
 const query=await searchParams;
 const status=isReviewStatus(query.status)?query.status:'pending_verification';
 const after=isReviewStatus(query.status)&&typeof query.after==='string'&&memberAdminUuid.test(query.after)?query.after:undefined;
 const result=await listPilotApplicationReviews(status,after);
 if(result.status==='unauthenticated')redirect('/login?reason=authentication-required');
 if(result.status==='forbidden')return <AccessState status="forbidden"/>;
 if(result.status!=='authorized')return <AccessState status="unavailable" retryHref="/admin/applications"/>;
 return <AppShell isAdmin documentNavigation>
  <h1 className="text-3xl font-semibold tracking-tight">Aviator applications</h1>
  <form action="/admin/applications" method="get" className="flex flex-wrap items-end gap-3">
   <label className="grid gap-2 text-sm font-medium" htmlFor="application-status-filter">Application status
    <select id="application-status-filter" name="status" defaultValue={status} className="min-h-11 rounded-lg border border-zinc-300 bg-transparent px-3 text-base">
     {reviewStatuses.map(value=><option key={value} value={value}>{applicationStatusLabels[value]}</option>)}
    </select>
   </label>
   <button type="submit" className="min-h-11 rounded-lg bg-zinc-900 px-4 text-white">Apply filter</button>
  </form>
  {result.data.rows.length===0?<p>{after?'No more applications in this status.':'No applications in this status.'}</p>:
   <ul aria-label={applicationStatusLabels[status]} className="divide-y divide-zinc-200 rounded-xl border border-zinc-200">
    {result.data.rows.map(row=><li key={row.userId} className="flex flex-wrap items-center justify-between gap-3 p-4">
     <div className="min-w-0">
      <a href={'/admin/applications/'+row.userId} className="inline-flex min-h-11 items-center font-medium underline underline-offset-4 [overflow-wrap:anywhere]">{row.email}</a>
      <p className="text-sm text-zinc-600">Submitted <time dateTime={row.submittedAt}>{dateFormat.format(new Date(row.submittedAt))} UTC</time></p>
     </div>
     <span className="text-sm">{applicationStatusLabels[row.status]}</span>
    </li>)}
   </ul>}
  {(after||result.data.next)&&<nav aria-label="Application pages" className="flex flex-wrap gap-5 text-sm">
   {after&&<a className="inline-flex min-h-11 items-center underline" href={'/admin/applications?status='+status}>First page</a>}
   {result.data.next&&<a className="inline-flex min-h-11 items-center underline" href={'/admin/applications?status='+status+'&after='+result.data.next}>Next page</a>}
  </nav>}
 </AppShell>;
}
