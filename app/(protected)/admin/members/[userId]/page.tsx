import type {Metadata} from 'next';
import {notFound,redirect} from 'next/navigation';
import {getAdminMemberDetails} from '../../../../../lib/auth/member-admin-query';
import AccessState from '../../../_components/access-state';
import AppShell from '../../../_components/app-shell';

export const dynamic='force-dynamic';
export const metadata:Metadata={title:'Member record | Volo',robots:{index:false,follow:false}};

export default async function MemberRecordPage({params}:{params:Promise<{userId:string}>}){
 const {userId}=await params;
 const result=await getAdminMemberDetails(userId);
 if(result.status==='unauthenticated')redirect('/login?reason=authentication-required');
 if(result.status==='forbidden')return <AccessState status="forbidden"/>;
 if(result.status==='missing')notFound();
 if(result.status!=='authorized')return <AccessState status="unavailable" retryHref={'/admin/members/'+encodeURIComponent(userId)}/>;

 const {member}=result;
 // Document restores run the protected shell's access recheck before showing the record.
 return <AppShell isAdmin documentNavigation>
  {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
  <a href="/admin/members" className="w-fit underline underline-offset-4">Back to members</a>
  <section className="max-w-xl space-y-5">
   <h1 className="text-3xl font-semibold tracking-tight">{member.displayName?.trim()||'Member without a pilot profile'}</h1>
   <dl className="space-y-4 text-sm">
    <div><dt className="font-medium">Member ID</dt><dd>{member.userId}</dd></div>
    <div><dt className="font-medium">PPL Certificate Number</dt><dd className="[overflow-wrap:anywhere]">{member.pplCertificateNumber??'Not provided'}</dd></div>
   </dl>
  </section>
 </AppShell>;
}
