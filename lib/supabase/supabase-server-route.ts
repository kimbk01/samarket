import { createServerClient } from "@supabase/ssr";
import { sanitizeSupabaseAuthCookiesForServer } from "@/lib/supabase/sanitize-supabase-auth-cookies";
import { cookies, headers } from "next/headers";
import { logServerSessionRefreshDiag } from "@/lib/auth/server-session-refresh-diag";
import { cookieSecureFromNextHeaders } from "@/lib/auth/cookie-secure-flag";

export async function createSupabaseRouteHandlerClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!url || !anon) return null;

  const cookieStore = await cookies();
  const cookieSecure = await cookieSecureFromNextHeaders();
  const requestHeaders = await headers();

  return createServerClient(url, anon, {
    cookieOptions: {
      path: "/",
      sameSite: "lax",
      secure: cookieSecure,
    },
    cookies: {
      getAll() {
        return sanitizeSupabaseAuthCookiesForServer(cookieStore.getAll(), "route_or_rsc");
      },
      setAll(cookiesToSet: { name: string; value: string; options?: Record<string, unknown> }[]) {
        logServerSessionRefreshDiag({
          component: "route_or_rsc",
          requestCookies: cookieStore.getAll(),
          cookiesToSet,
          headers: requestHeaders,
        });
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options)
          );
        } catch {
          /* Route Handler에서 읽기 전용인 경우 무시 */
        }
      },
    },
  });
}
