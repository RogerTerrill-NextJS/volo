import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getPageAccess } from '../../../lib/auth/page-access';
import { applicationStatusLabels, getOwnPilotApplication } from '../../../lib/auth/pilot-application';
import { getOwnPilotRegistration } from '../../../lib/auth/pilot-registration';
import { readRegistrationPolicies } from '../../../lib/auth/pilot-registration-input';
import RegistrationForm from './registration-form';
import AccessState from '../../(protected)/_components/access-state';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Aviator application | Volo', robots: { index: false, follow: false }, referrer: 'same-origin' };

const descriptions = {
  draft: 'Your account is set up. Complete your application to send it for review.',
  pending_verification: 'Your application was submitted and is awaiting review.',
  under_review: 'An administrator is reviewing your application.',
  additional_information_required: 'An administrator requested more information about your application.',
  approved: 'Your application was approved.',
  declined: 'Your application was declined.',
};

export default async function ApplicationPage() {
  const access = await getPageAccess();
  if (access.status === 'authorized') redirect('/dashboard?from=application');
  const application = access.status === 'forbidden' ? await getOwnPilotApplication() : { status: 'unavailable' as const };

  const editable = application.status === 'found' &&
    (application.applicationStatus === 'draft' || application.applicationStatus === 'additional_information_required');
  const policies = editable ? readRegistrationPolicies(process.env.VOLO_REGISTRATION_POLICIES) : null;
  const draft = policies ? await getOwnPilotRegistration() : null;

  return (
    <div className="mx-auto w-full max-w-2xl flex-1 px-6 py-12 sm:py-16">
      {application.status !== 'found' ? (
        <AccessState status={application.status === 'missing' ? 'forbidden' : 'unavailable'} retryHref="/account/application" />
      ) : (
        <main className="space-y-6">
          <h1 className="text-3xl font-semibold tracking-tight">Aviator application</h1>
          <section aria-labelledby="application-status" className="space-y-3 rounded-xl border border-zinc-200 p-4 sm:p-6">
            <h2 id="application-status" className="text-lg font-semibold">{applicationStatusLabels[application.applicationStatus]}</h2>
            <p>{descriptions[application.applicationStatus]}</p>
            {application.informationRequest && <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{application.informationRequest}</p>}
          </section>
          {editable && (draft && policies ? (
            <RegistrationForm key={draft.revision} draft={draft} policies={policies} />
          ) : (
            <p>Application submission is temporarily unavailable. Try again in a moment.</p>
          ))}
          <form action="/auth/logout" method="post">
            <button type="submit" className="min-h-11 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-4">Sign out</button>
          </form>
        </main>
      )}
    </div>
  );
}
