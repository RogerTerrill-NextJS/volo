import 'server-only';

import { flightMutationClient } from '../flights/client';
import { invitationEmail } from './invitation-send';
import type { RegistrationDetails } from './pilot-registration-input';

export type RegistrationDraft = {
  email: string;
  revision: number;
  username: string;
  details: Partial<RegistrationDetails>;
};

export async function getOwnPilotRegistration(): Promise<RegistrationDraft | null> {
  try {
    const client = await flightMutationClient();
    const { data, error } = await client.rpc('get_own_pilot_registration').retry(false);
    if (error || !data || typeof data !== 'object' || Array.isArray(data)) return null;

    const { email, revision, username, details } = data;
    if (typeof email !== 'string' || !invitationEmail(email) ||
        typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) return null;

    const previous: Partial<RegistrationDetails> = {};
    if (details && typeof details === 'object' && !Array.isArray(details)) {
      for (const field of ['firstName', 'middleName', 'lastName', 'certificate', 'certificateNumber', 'homeAirport'] as const) {
        const value = details[field];
        if (typeof value === 'string') previous[field] = value;
      }
      if (Array.isArray(details.ratings)) {
        previous.ratings = details.ratings.filter((value): value is string => typeof value === 'string');
      }
    }

    return { email, revision, username: typeof username === 'string' ? username : '', details: previous };
  } catch {
    return null;
  }
}
