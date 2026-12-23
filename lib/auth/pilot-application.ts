import 'server-only';
import { createServerSupabaseClient } from '../supabase/server';
import type { Database } from '../supabase/database.types';
import { createMembershipTransport } from './membership-transport';

type ApplicationStatus = Database['public']['Enums']['pilot_application_status'];
export const applicationStatusLabels = {
  draft: 'Application draft',
  pending_verification: 'Pending Verification',
  under_review: 'Under Review',
  additional_information_required: 'Additional Information Required',
  approved: 'Approved',
  declined: 'Declined',
} satisfies Record<ApplicationStatus, string>;

type OwnApplication =
  | { status: 'found'; applicationStatus: ApplicationStatus; informationRequest: string | null }
  | { status: 'missing' | 'unavailable' };

/** Owner visibility is enforced in the database using the caller's session. */
export async function getOwnPilotApplication(): Promise<OwnApplication> {
  const transport = createMembershipTransport();
  try {
    const client = await createServerSupabaseClient({ cookieMode: 'read-only', fetch: transport.fetch });
    const { data, error } = await client.from('pilot_applications')
      .select('status,information_request').limit(2).retry(false).maybeSingle();
    if (error || transport.isUnavailable()) return { status: 'unavailable' };
    if (!data) return { status: 'missing' };
    if (!Object.hasOwn(applicationStatusLabels, data.status)) return { status: 'unavailable' };
    if (data.status === 'additional_information_required') {
      if (typeof data.information_request !== 'string' || !data.information_request.trim() || data.information_request.length > 2000)
        return { status: 'unavailable' };
    } else if (data.information_request !== null) return { status: 'unavailable' };
    return { status: 'found', applicationStatus: data.status, informationRequest: data.information_request };
  } catch {
    return { status: 'unavailable' };
  } finally {
    transport.close();
  }
}
