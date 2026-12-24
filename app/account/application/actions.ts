'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { createConfirmationAuthTransport, verifyConfirmationSession } from '../../../lib/auth/invitation-confirmation-auth';
import { createConfirmationStore } from '../../../lib/auth/invitation-confirmation-store';
import { readMutationForm } from '../../../lib/auth/mutation-input';
import { checkMutationOrigin } from '../../../lib/auth/mutation-request';
import { parsePilotRegistration, type RegistrationErrors } from '../../../lib/auth/pilot-registration-input';
import { getRegistrationPolicies } from '../../../lib/auth/registration-policies';
import { createServerSupabaseClient } from '../../../lib/supabase/server';

export type RegistrationFeedback = { message: string; errors?: RegistrationErrors };

export async function submitPilotRegistration(_: RegistrationFeedback | null, form: FormData): Promise<RegistrationFeedback> {
  const unavailable = { message: 'Application submission is temporarily unavailable. Try again in a moment.' };
  const denied = { message: 'Your session could not be verified. Sign in again to continue.' };
  const origin = checkMutationOrigin(new Headers(await headers()), process.env.VOLO_MUTATION_ORIGIN ?? '');
  if (origin) return origin === 'unavailable' ? unavailable : denied;

  const policies = getRegistrationPolicies(process.env);
  if (!policies) return unavailable;

  let fields: Record<string, string>;
  try {
    fields = readMutationForm(form, 10_000, ['ratings']);
  } catch {
    return { message: 'The application could not be read. Check your entries and try again.' };
  }
  const parsed = parsePilotRegistration(fields, policies);
  if (!parsed.ok) {
    if (parsed.stale) return { message: 'The policies have changed. Reload the page to review the current versions.' };
    return { message: 'Check your application and try again.', errors: parsed.errors };
  }

  const transport = createConfirmationAuthTransport();
  let result;
  try {
    const client = await createServerSupabaseClient({ cookieMode: 'read-only', fetch: transport.fetch });
    const session = await verifyConfirmationSession(client);
    if (transport.isUnavailable() || session.code === 'unavailable') return unavailable;
    if (session.code !== 'verified') return denied;
    result = await createConfirmationStore().submitRegistration(session.identity, parsed.value, policies);
  } catch {
    return unavailable;
  } finally {
    transport.close();
  }

  if (result === 'submitted' || result === 'already_submitted') redirect('/account/application');
  if (result === 'denied') return denied;
  if (result === 'conflict') return { message: 'Your application has changed. Reload the page for its current status.' };
  if (result === 'username_taken') {
    return { message: 'Choose another username.', errors: { username: 'This username is already in use.' } };
  }
  return result === 'invalid' ? { message: 'Check your application and try again.' } : unavailable;
}
