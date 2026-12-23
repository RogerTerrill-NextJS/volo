import type {Metadata} from 'next';
import {notFound,redirect} from 'next/navigation';
import {getPilotApplicationReview} from '../../../../../lib/auth/pilot-application-admin';
import {applicationStatusLabels} from '../../../../../lib/auth/pilot-application';
import AccessState from '../../../_components/access-state';
import AppShell from '../../../_components/app-shell';
import ReviewForm from './review-form';

export const dynamic='force-dynamic';
export const metadata:Metadata={title:'Review aviator application | Volo',robots:{index:false,follow:false},referrer:'same-origin'};
const dateFormat=new Intl.DateTimeFormat('en-US',{dateStyle:'medium',timeStyle:'short',timeZone:'UTC'});
const outcomeLabels:Record<string,string>={matched:'Matched',inconclusive:'Inconclusive or no result',mismatch:'Information did not match'};

export default async function ReviewPage({params}:{params:Promise<{userId:string}>}){
 const {userId}=await params;
 const result=await getPilotApplicationReview(userId);
 if(result.status==='unauthenticated')redirect('/login?reason=authentication-required');
 if(result.status==='forbidden')return <AccessState status="forbidden"/>;
 if(result.status!=='authorized')return <AccessState status="unavailable" retryHref={'/admin/applications/'+encodeURIComponent(userId)}/>;
 if(!result.data)notFound();
 const {email,status,revision,submittedAt,informationRequest,details,history}=result.data;
 return <AppShell isAdmin documentNavigation>
  {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
  <a href="/admin/applications" className="inline-flex min-h-11 w-fit items-center underline underline-offset-4">Back to applications</a>
  <header className="space-y-2">
   <h1 className="text-3xl font-semibold tracking-tight [overflow-wrap:anywhere]">{details?[details.firstName,details.middleName,details.lastName].filter(Boolean).join(' '):email}</h1>
   <p className="font-medium">{applicationStatusLabels[status]}</p>
   <p className="text-sm text-zinc-600">Submitted <time dateTime={submittedAt}>{dateFormat.format(new Date(submittedAt))} UTC</time></p>
  </header>
  <section aria-labelledby="submitted-details" className="space-y-4 rounded-xl border border-zinc-200 p-5">
   <h2 id="submitted-details" className="text-xl font-semibold">Submitted details</h2>
   <dl className="grid gap-4 text-sm [overflow-wrap:anywhere] sm:grid-cols-2">
    <div><dt className="font-medium">Invitation email</dt><dd>{email}</dd></div>
    {details&&<>
     <div><dt className="font-medium">Pilot certificate</dt><dd>{details.certificate}</dd></div>
     <div><dt className="font-medium">Pilot certificate number</dt><dd>{details.certificateNumber}</dd></div>
     <div><dt className="font-medium">Home airport</dt><dd>{details.homeAirport}</dd></div>
     <div><dt className="font-medium">Pilot ratings</dt><dd>{details.ratings.length?details.ratings.join(', '):'None listed'}</dd></div>
    </>}
   </dl>
   {!details&&<p className="text-sm">The submitted pilot details are unavailable. Approval requires a complete submission.</p>}
  </section>
  {(status==='under_review'||status==='pending_verification')&&<section aria-labelledby="application-decision" className="space-y-4">
   <h2 id="application-decision" className="text-xl font-semibold">Review decision</h2>
   {status==='pending_verification'?<ReviewForm key={revision} userId={userId} revision={revision} decision="under_review"/>:<>
    <div className="space-y-2 text-sm">
     <p>Use the <a href="https://www.faa.gov/licenses_certificates/airmen_certification/interactive_airmen_inquiry" rel="noreferrer" className="underline underline-offset-4">FAA Airmen Inquiry</a> or another appropriate FAA verification resource.</p>
     <ol className="list-decimal space-y-1 pl-5">
      <li>Compare the applicant’s name and pilot credentials with the FAA record.</li>
      <li>Record the source, date and outcome. If the search is inconclusive, request the details needed to continue.</li>
     </ol>
    </div>
    {details&&<ReviewForm key={revision+'approve'} userId={userId} revision={revision} decision="approved"/>}
    <ReviewForm key={revision+'request'} userId={userId} revision={revision} decision="additional_information_required"/>
    <ReviewForm key={revision+'decline'} userId={userId} revision={revision} decision="declined"/>
   </>}
  </section>}
  {informationRequest&&<section aria-labelledby="request-message" className="space-y-2">
   <h2 id="request-message" className="text-xl font-semibold">Message to the applicant</h2>
   <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{informationRequest}</p>
  </section>}
  {status==='declined'&&<p className="text-sm">This decision is final. The applicant has no member access.</p>}
  <section aria-labelledby="review-history" className="space-y-3">
   <h2 id="review-history" className="text-xl font-semibold">Review history</h2>
   <ol className="space-y-3">
    {history.map(event=><li key={event.revision} className="space-y-2 rounded-lg border border-zinc-200 p-4 text-sm [overflow-wrap:anywhere]">
     <p className="font-medium">{applicationStatusLabels[event.status]}</p>
     <p><time dateTime={event.createdAt}>{dateFormat.format(new Date(event.createdAt))} UTC</time> · {event.status==='pending_verification'?'Applicant':'Reviewer '+event.actorId}</p>
     {event.verificationReference&&<p>{event.verificationReference} · {event.verificationDate} · {outcomeLabels[event.verificationOutcome??'']}</p>}
     {event.internalNote&&<p className="whitespace-pre-wrap"><span className="font-medium">Internal note</span><br/>{event.internalNote}</p>}
    </li>)}
   </ol>
  </section>
 </AppShell>;
}
