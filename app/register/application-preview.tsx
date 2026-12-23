import { credentialLabels } from '../../lib/profiles/credentials';

const textFields = [
  { id: 'first-name', label: 'First name', autoComplete: 'given-name' },
  { id: 'middle-name', label: 'Middle name (optional)', autoComplete: 'additional-name' },
  { id: 'last-name', label: 'Last name', autoComplete: 'family-name' },
  { id: 'email', label: 'Email', type: 'email', autoComplete: 'email' },
  { id: 'certificate-number', label: 'Pilot certificate number' },
  { id: 'home-airport', label: 'Home airport' },
  { id: 'username', label: 'Username', autoComplete: 'username' },
  { id: 'password', label: 'Password', type: 'password', autoComplete: 'new-password' },
];

const control = 'min-h-11 w-full min-w-0 rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2';

export default function ApplicationPreview() {
  return (
    <fieldset disabled aria-describedby="registration-preview-note" className="min-w-0 space-y-4 rounded-xl border border-zinc-200 p-4 sm:p-6">
      <legend className="px-1 text-lg font-semibold">Aviator application</legend>
      <p id="registration-preview-note" className="text-sm text-zinc-700">Your invitation is verified. This is a preview of the application. Registration applications are not open yet.</p>
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        {textFields.map(({ id, label, type = 'text', autoComplete }) => (
          <label key={id} htmlFor={`register-${id}`} className="min-w-0 space-y-2 text-sm font-medium">
            <span className="block">{label}</span>
            <input id={`register-${id}`} className={control} type={type} autoComplete={autoComplete} />
          </label>
        ))}
      </div>
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        <fieldset className="min-w-0">
          <legend className="text-sm font-medium">Pilot certificate type</legend>
          {credentialLabels.certificates.map(label => (
            <label key={label} className="flex min-h-11 items-center gap-3 text-sm">
              <input type="radio" name="registration-certificate-type" className="h-4 w-4 shrink-0" />
              <span>{label}</span>
            </label>
          ))}
        </fieldset>
        <fieldset className="min-w-0">
          <legend className="text-sm font-medium">Pilot ratings</legend>
          {credentialLabels.ratings.map(label => (
            <label key={label} className="flex min-h-11 items-center gap-3 text-sm">
              <input type="checkbox" className="h-4 w-4 shrink-0" />
              <span>{label}</span>
            </label>
          ))}
        </fieldset>
      </div>
    </fieldset>
  );
}
