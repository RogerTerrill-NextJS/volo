import Link from "../../_components/progress-link";
import ProtectedNavigation from './protected-navigation';

const navigationClass="inline-flex min-h-11 items-center rounded-lg px-2 py-2 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-4";

function DocumentLink({href,className,children}:{href:string;className:string;children:React.ReactNode}){
  return <a href={href} className={className}>{children}</a>;
}

export default function AppShell({children,isAdmin=false,documentNavigation=false}:{
  children:React.ReactNode;isAdmin?:boolean;documentNavigation?:boolean;
}){
  const NavigationLink=documentNavigation?DocumentLink:Link;
  return (
    <ProtectedNavigation>
      <header className="mb-10 flex flex-wrap items-center justify-between gap-4 border-b border-zinc-200 pb-6">
        <span className="text-xl font-semibold tracking-tight">Volo</span>
        <nav aria-label="App navigation" className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm font-medium">
          <NavigationLink href="/dashboard" prefetch={false} className={navigationClass}>
            Dashboard
          </NavigationLink>
          <NavigationLink href="/dashboard/flights" prefetch={false} className={navigationClass}>Flight Board</NavigationLink>
          <NavigationLink href="/notifications" prefetch={false} className={navigationClass}>Notifications</NavigationLink>
          <NavigationLink href="/messages" prefetch={false} className={navigationClass}>Messages</NavigationLink>
          <NavigationLink href="/directory" prefetch={false} className={navigationClass}>
            Pilot directory
          </NavigationLink>
          <NavigationLink href="/reports" prefetch={false} className={navigationClass}>Report and support</NavigationLink>
          <NavigationLink href="/profile/edit" prefetch={false} className={navigationClass}>My profile</NavigationLink>
          {isAdmin && <NavigationLink href="/admin/invitations" prefetch={false} className={navigationClass}>
            Invitations
          </NavigationLink>}
          {isAdmin && <DocumentLink href="/admin/applications" className={navigationClass}>Aviator applications</DocumentLink>}
          {isAdmin && <NavigationLink href="/admin/members" prefetch={false} className={navigationClass}>Members</NavigationLink>}
          {isAdmin && <NavigationLink href="/admin/reports" prefetch={false} className={navigationClass}>Reports</NavigationLink>}
          {isAdmin && <NavigationLink href="/admin/metrics" prefetch={false} className={navigationClass}>MVP metrics</NavigationLink>}
          {isAdmin && <NavigationLink href="/admin/flights" prefetch={false} className={navigationClass}>Flight moderation</NavigationLink>}
          <NavigationLink href="/" className={navigationClass}>
            Back to home
          </NavigationLink>
          <form action="/auth/logout" method="post">
            <button type="submit" className={navigationClass}>Sign out</button>
          </form>
        </nav>
      </header>
      <main className="flex flex-col gap-10">{children}</main>
    </ProtectedNavigation>
  );
}
