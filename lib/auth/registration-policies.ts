import { resolveMutationOrigin } from './mutation-origin.mjs';
import { readRegistrationPolicies, type RegistrationPolicies } from './pilot-registration-input.ts';

export function getPreviewRegistrationPolicies(env: Record<string, string | undefined>): RegistrationPolicies | null {
  if (env.VERCEL_ENV !== 'preview' || env.VOLO_REGISTRATION_PREVIEW_POLICIES !== 'true' ||
      env.VOLO_REGISTRATION_POLICIES) return null;

  try {
    const origin = resolveMutationOrigin(env);
    return {
      terms: { url: `${origin}/preview-policies/terms`, version: 'preview-terms-v1' },
      privacy: { url: `${origin}/preview-policies/privacy`, version: 'preview-privacy-v1' },
    };
  } catch {
    return null;
  }
}

export function getRegistrationPolicies(env: Record<string, string | undefined>): RegistrationPolicies | null {
  return readRegistrationPolicies(env.VOLO_REGISTRATION_POLICIES) ?? getPreviewRegistrationPolicies(env);
}
