'use client';

import { useActionState, useState } from 'react';
import { credentialLabels, credentialOptions } from '../../../lib/profiles/credentials';
import type { RegistrationDraft } from '../../../lib/auth/pilot-registration';
import type { RegistrationPolicies } from '../../../lib/auth/pilot-registration-input';
import { submitPilotRegistration } from './actions';

const textFields = [
  { name: 'first_name', key: 'firstName', label: 'First name', autocomplete: 'given-name', required: true, max: 120 },
  { name: 'middle_name', key: 'middleName', label: 'Middle name (optional)', autocomplete: 'additional-name', required: false, max: 120 },
  { name: 'last_name', key: 'lastName', label: 'Last name', autocomplete: 'family-name', required: true, max: 120 },
  { name: 'username', key: 'username', label: 'Username', autocomplete: 'username', required: true, max: 24 },
  { name: 'certificate_number', key: 'certificateNumber', label: 'Pilot certificate number', autocomplete: 'off', required: true, max: 120 },
  { name: 'home_airport', key: 'homeAirport', label: 'Home airport identifier', autocomplete: 'off', required: true, max: 12 },
] as const;
const controlClass = 'min-h-11 w-full rounded-lg border border-zinc-400 bg-white px-3 py-2 text-zinc-900 focus-visible:outline-2 focus-visible:outline-offset-2';
const policyLinkClass = 'underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-4';

export default function RegistrationForm({ draft, policies }: { draft: RegistrationDraft; policies: RegistrationPolicies }) {
  const [feedback, action, pending] = useActionState(submitPilotRegistration, null, '/account/application');
  const [details, setDetails] = useState({ ...draft.details, username: draft.username });
  const [accepted, setAccepted] = useState({ terms: false, privacy: false });
  const errors = feedback?.errors;
  const update = (key: string, value: string) => setDetails(current => ({ ...current, [key]: value }));

  return (
    <form action={action} className="space-y-5 rounded-xl border border-zinc-200 p-4 sm:p-6">
      <h2 className="text-lg font-semibold">{draft.revision === 0 ? 'Application details' : 'Update your application'}</h2>
      <p className="break-all text-sm"><span className="font-medium">Verified email</span> {draft.email}</p>
      <input type="hidden" name="revision" value={draft.revision} />
      <input type="hidden" name="terms_version" value={policies.terms.version} />
      <input type="hidden" name="privacy_version" value={policies.privacy.version} />

      <div className="grid gap-4 sm:grid-cols-2">
        {textFields.map(({ name, key, label, autocomplete, required, max }) => (
          <div key={name} className="space-y-1">
            <label className="block text-sm font-medium" htmlFor={name}>{label}</label>
            <input
              id={name} name={name} value={details[key] ?? ''} onChange={event => update(key, event.target.value)}
              required={required} maxLength={max} autoComplete={autocomplete} className={controlClass}
              aria-invalid={errors?.[name] ? true : undefined}
              aria-describedby={errors?.[name] ? `${name}-error` : name === 'username' ? 'username-help' : undefined}
            />
            {errors?.[name] && <p id={`${name}-error`} className="text-sm text-red-800">{errors[name]}</p>}
            {name === 'username' && !errors?.username && <p id="username-help" className="text-sm text-zinc-600">Use 3 to 24 letters, numbers or underscores.</p>}
          </div>
        ))}
      </div>

      <div className="space-y-1">
        <label className="block text-sm font-medium" htmlFor="certificate">Pilot certificate type</label>
        <select id="certificate" name="certificate" required className={controlClass}
          value={credentialOptions('certificates', [details.certificate ?? '']).find(option => option.checked && !option.legacy)?.value ?? ''}
          onChange={event => update('certificate', event.target.value)}
          aria-invalid={errors?.certificate ? true : undefined} aria-describedby={errors?.certificate ? 'certificate-error' : undefined}
        >
          <option value="">Select a certificate type</option>
          {credentialLabels.certificates.map(certificate => <option key={certificate}>{certificate}</option>)}
        </select>
        {errors?.certificate && <p id="certificate-error" className="text-sm text-red-800">{errors.certificate}</p>}
      </div>

      <fieldset aria-describedby={errors?.ratings ? 'ratings-error' : undefined}>
        <legend className="text-sm font-medium">Pilot ratings (optional)</legend>
        {credentialOptions('ratings', details.ratings ?? []).filter(option => !option.legacy).map(({ value, checked }) => (
          <label key={value} className="flex min-h-11 items-center gap-3 text-sm">
            <input type="checkbox" name="ratings" value={value} checked={checked} onChange={event => {
              const selected = event.target.checked;
              setDetails(current => {
                const ratings = credentialOptions('ratings', current.ratings ?? []).filter(option => option.checked && option.value !== value).map(option => option.value);
                return { ...current, ratings: selected ? [...ratings, value] : ratings };
              });
            }} />
            {value}
          </label>
        ))}
        {errors?.ratings && <p id="ratings-error" className="text-sm text-red-800">{errors.ratings}</p>}
      </fieldset>

      <fieldset aria-describedby={errors?.policies ? 'policies-error' : undefined}>
        <legend className="text-sm font-medium">Required acknowledgments</legend>
        {([['terms', 'Terms of Service'], ['privacy', 'Privacy Policy']] as const).map(([key, label]) => (
          <div key={key} className="flex min-h-11 flex-wrap items-center gap-x-2 text-sm">
            <label className="flex min-h-11 items-center gap-3">
              <input type="checkbox" name={`accepted_${key}`} value="yes" required checked={accepted[key]}
                aria-label={`I acknowledge the ${label}`} onChange={event => setAccepted({ ...accepted, [key]: event.target.checked })} />
              I acknowledge the
            </label>
            <a href={policies[key].url} target="_blank" rel="noreferrer" className={policyLinkClass}>{label} <span className="sr-only">(opens in a new tab)</span></a>
          </div>
        ))}
        {errors?.policies && <p id="policies-error" className="text-sm text-red-800">{errors.policies}</p>}
      </fieldset>

      {feedback && <p role="alert" className="text-sm text-red-800">{feedback.message}</p>}
      <button type="submit" disabled={pending}
        className="min-h-11 rounded-lg bg-sky-800 px-4 py-2 font-medium text-white hover:bg-sky-900 focus-visible:outline-2 focus-visible:outline-offset-4 disabled:opacity-60">
        {pending ? 'Submitting…' : draft.revision === 0 ? 'Submit application' : 'Resubmit application'}
      </button>
    </form>
  );
}
