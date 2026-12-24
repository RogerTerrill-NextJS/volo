import type { Metadata } from 'next';
import Link from '../_components/progress-link';
import { getVerifiedInvitationSetup } from '../../lib/auth/invitation-setup';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Register | Volo',
  description: 'Registration for invited aviators.',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

const linkClass = 'w-fit text-sm font-medium underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-4';

export default async function RegisterPage() {
  const invitation = await getVerifiedInvitationSetup();

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-6 py-12 sm:py-16">
      <h1 className="text-3xl font-semibold tracking-tight">Register</h1>
      {invitation.status === 'authorized' ? (
        <>
          <p className="text-zinc-700">Set your password to continue to the aviator application.</p>
          <Link href="/account/setup" prefetch={false} className={linkClass}>Continue account setup</Link>
        </>
      ) : invitation.status === 'unavailable' ? (
        <>
          <p className="text-zinc-700">We couldn’t check your invitation. Try again in a moment.</p>
          <a href="/register" className={linkClass}>Try again</a>
        </>
      ) : (
        <p className="text-zinc-700">Open the invitation email and accept your invitation to continue. If your link no longer works, ask the person who invited you for a new one.</p>
      )}
      <Link href="/login" prefetch={false} className={linkClass}>Back to sign in</Link>
    </main>
  );
}
