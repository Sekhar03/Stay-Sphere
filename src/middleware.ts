import { NextRequest, NextResponse } from "next/server";
import { jwtVerify } from "jose";

const TOKEN_COOKIE_NAME = "staysphere_token";

function getSecretBytes(): Uint8Array {
  const secret =
    process.env.JWT_SECRET ||
    process.env.COOKIE_SECRET ||
    process.env.NEXTAUTH_SECRET ||
    (process.env.NODE_ENV === "production" ? "" : "staysphere_dev_fallback_secret_key_32chars_min");
  return new TextEncoder().encode(secret);
}

export async function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const token = req.cookies.get(TOKEN_COOKIE_NAME)?.value;

  const isOwnerRoute =
    pathname.startsWith("/owner/dashboard") || pathname.startsWith("/owner/properties");
  const isStaffRoute = pathname.startsWith("/staff/dashboard");
  const isTenantDashboard = pathname.startsWith("/dashboard");

  const loginUrl = isOwnerRoute || isStaffRoute ? "/owner" : "/login";

  if (!token) {
    const dest = new URL(loginUrl, req.url);
    dest.searchParams.set("redirect", `${pathname}${search}`);
    return NextResponse.redirect(dest);
  }

  try {
    const secretBytes = getSecretBytes();
    if (secretBytes.length === 0) {
      return NextResponse.redirect(new URL(loginUrl, req.url));
    }

    const { payload } = await jwtVerify(token, secretBytes, { algorithms: ["HS256"] });
    const role = typeof payload.role === "string" ? payload.role : "";

    if (!role) {
      const dest = new URL(loginUrl, req.url);
      dest.searchParams.set("redirect", `${pathname}${search}`);
      return NextResponse.redirect(dest);
    }

    if (isOwnerRoute && role !== "PG_OWNER" && role !== "SUPER_ADMIN") {
      return NextResponse.redirect(
        new URL(role === "PG_STAFF" ? "/staff/dashboard" : "/dashboard", req.url)
      );
    }

    if (isStaffRoute && role !== "PG_STAFF" && role !== "SUPER_ADMIN") {
      return NextResponse.redirect(
        new URL(role === "PG_OWNER" ? "/owner/dashboard" : "/dashboard", req.url)
      );
    }

    if (isTenantDashboard && role !== "CUSTOMER_TENANT" && role !== "SUPER_ADMIN") {
      return NextResponse.redirect(
        new URL(role === "PG_OWNER" ? "/owner/dashboard" : "/staff/dashboard", req.url)
      );
    }

    return NextResponse.next();
  } catch {
    const dest = new URL(loginUrl, req.url);
    dest.searchParams.set("redirect", `${pathname}${search}`);
    const res = NextResponse.redirect(dest);
    res.cookies.delete(TOKEN_COOKIE_NAME);
    return res;
  }
}

export const config = {
  matcher: [
    "/owner/dashboard/:path*",
    "/owner/properties/:path*",
    "/staff/dashboard/:path*",
    "/dashboard/:path*",
  ],
};
