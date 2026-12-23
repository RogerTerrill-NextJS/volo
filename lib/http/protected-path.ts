import "server-only";

/** Cache policy only; each protected boundary independently authorizes requests. */
export function isProtectedPagePath(pathname: string): boolean {
  return pathname === "/" || pathname === "/login" || pathname === "/login/"
    || pathname === "/register" || pathname === "/register/"
    || pathname === "/account/application" || pathname === "/account/application/"
    || pathname === "/account/setup" || pathname === "/account/setup/"
    || pathname === "/dashboard" || pathname.startsWith("/dashboard/")
    || pathname === "/reports" || pathname.startsWith("/reports/")
    || pathname === "/notifications" || pathname.startsWith("/notifications/")
    || pathname === "/messages" || pathname.startsWith("/messages/")
    || pathname === "/directory" || pathname.startsWith("/directory/")
    || pathname === "/admin" || pathname.startsWith("/admin/");
}
