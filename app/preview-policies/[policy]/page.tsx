import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getPreviewRegistrationPolicies } from '../../../lib/auth/registration-policies';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Policy test copy | AirPal',
  robots: { index: false, follow: false },
};

const copies = {
  terms: {
    title: 'Terms of Service',
    body: 'Use this preview to test registration and application review. Submit fictional pilot details for an authorized test account.',
  },
  privacy: {
    title: 'Privacy Policy',
    body: 'The registration test records the details you submit and the versions of both acknowledgments. Authorized reviewers can see the application and ask for corrections. Use fictional details for the test.',
  },
};

export default async function PreviewPolicyPage({ params }: { params: Promise<{ policy: string }> }) {
  const { policy } = await params;
  const policies = getPreviewRegistrationPolicies(process.env);
  if (!policies || (policy !== 'terms' && policy !== 'privacy')) notFound();
  const copy = copies[policy];

  return (
    <main className="mx-auto w-full max-w-2xl flex-1 space-y-5 px-6 py-12 sm:py-16">
      <h1 className="text-3xl font-semibold tracking-tight">{copy.title}</h1>
      <p className="font-medium">Preview test copy</p>
      <p>{copy.body}</p>
      <p className="text-sm">Version {policies[policy].version}</p>
    </main>
  );
}
