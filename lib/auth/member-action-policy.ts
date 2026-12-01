/**
 * P0-R2 — Member mutation action-class policy (central authority).
 *
 * CLASS:
 * - PRODUCT_WRITE (DENY when restricted)
 * - EXEMPT (explicit restricted-safe)
 * - NON_MEMBER (not member-lifecycle gated)
 * - IDENTITY (authenticated identity only — no product-write gate)
 *
 * Do not paste per-route `if status === suspended|blocked`.
 */

import {
  isProductWriteDeniedMemberAccount,
  MEMBER_ACCOUNT_STATE_UNAVAILABLE,
  MEMBER_ACCOUNT_WRITE_DENIED_MESSAGE,
  resolveLoginDeniedForMemberAccount,
  resolveMemberAccountLifecycle,
  type MemberAccountProfileLike,
} from "@/lib/auth/member-account-state";

export type MemberActionClass = "PRODUCT_WRITE" | "EXEMPT" | "NON_MEMBER" | "IDENTITY";

export type MemberMutationPolicyClass = "DENY" | "ALLOW" | "EXEMPT" | "NON_MEMBER";

const ALL_LIFECYCLE = ["active", "suspended", "blocked", "withdrawn"] as const;

/**
 * Explicit EXEMPT — exact method+path inventory (14). Never wildcard /auth/* /account/* /support/*.
 * Restricted states may still perform these. Never "unguarded = exempt".
 */
export const MEMBER_MUTATION_EXEMPT_RULES: ReadonlyArray<{
  match: (pathname: string) => boolean;
  method?: "POST" | "PUT" | "PATCH" | "DELETE";
  inventoryPath: string;
  why: string;
  actor: "member";
  allowedStates: ReadonlyArray<"active" | "suspended" | "blocked" | "withdrawn">;
  allowedAction: string;
  dataMutationEffect: string;
}> = [
  {
    match: (p) => p === "/api/account/phone/send-otp",
    method: "POST",
    inventoryPath: "POST /api/account/phone/send-otp",
    why: "security recovery — phone OTP send",
    actor: "member",
    allowedStates: ALL_LIFECYCLE,
    allowedAction: "phone_send_otp",
    dataMutationEffect: "sends OTP; does not restore product access or change lifecycle",
  },
  {
    match: (p) => p === "/api/account/phone/verify-otp",
    method: "POST",
    inventoryPath: "POST /api/account/phone/verify-otp",
    why: "security recovery — phone OTP verify",
    actor: "member",
    allowedStates: ALL_LIFECYCLE,
    allowedAction: "phone_verify_otp",
    dataMutationEffect:
      "verifies phone fields; lifecycle promotion only for non-restricted rows — never clears suspend/block/withdraw (phone-otp-service isPhoneVerifyLifecyclePromotable)",
  },
  {
    match: (p) => p === "/api/auth/logout",
    method: "POST",
    inventoryPath: "POST /api/auth/logout",
    why: "logout — restricted-safe account exit",
    actor: "member",
    allowedStates: ALL_LIFECYCLE,
    allowedAction: "logout",
    dataMutationEffect: "ends current session only",
  },
  {
    match: (p) => p === "/api/auth/logout-all",
    method: "POST",
    inventoryPath: "POST /api/auth/logout-all",
    why: "logout-all — restricted-safe account exit",
    actor: "member",
    allowedStates: ALL_LIFECYCLE,
    allowedAction: "logout_all",
    dataMutationEffect: "revokes all sessions; does not restore product access",
  },
  {
    match: (p) => p === "/api/auth/native/exchange",
    method: "POST",
    inventoryPath: "POST /api/auth/native/exchange",
    why: "native session exchange — auth bootstrap",
    actor: "member",
    allowedStates: ALL_LIFECYCLE,
    allowedAction: "native_exchange",
    dataMutationEffect: "session cookie exchange; lifecycle still enforced on PRODUCT_WRITE",
  },
  {
    match: (p) => p === "/api/auth/password-login/resolve-identifier",
    method: "POST",
    inventoryPath: "POST /api/auth/password-login/resolve-identifier",
    why: "login identifier resolve — access path",
    actor: "member",
    allowedStates: ALL_LIFECYCLE,
    allowedAction: "login_resolve",
    dataMutationEffect: "identifier lookup only; no product mutation",
  },
  {
    match: (p) => p === "/api/auth/qr-login/start",
    method: "POST",
    inventoryPath: "POST /api/auth/qr-login/start",
    why: "PC QR login — logged-out PC creates a 2-minute login request (Owner 2026-11-08)",
    actor: "member",
    allowedStates: ALL_LIFECYCLE,
    allowedAction: "pc_qr_login_start",
    dataMutationEffect: "inserts one pc_login_requests row (hashes only); no member data; IP rate-limited",
  },
  {
    match: (p) => p === "/api/auth/qr-login/approve",
    method: "POST",
    inventoryPath: "POST /api/auth/qr-login/approve",
    why: "PC QR login — phone approves a PC login for the same account (auth bootstrap, like native exchange)",
    actor: "member",
    allowedStates: ALL_LIFECYCLE,
    allowedAction: "pc_qr_login_approve",
    dataMutationEffect: "marks one pending request approved; route denies blocked/withdrawn; no product mutation",
  },
  {
    match: (p) => p === "/api/auth/profile/ensure",
    method: "POST",
    inventoryPath: "POST /api/auth/profile/ensure",
    why: "profile ensure — auth bootstrap",
    actor: "member",
    allowedStates: ALL_LIFECYCLE,
    allowedAction: "profile_ensure",
    dataMutationEffect: "ensures profile row exists; must not clear moderation state",
  },
  {
    match: (p) => p === "/api/auth/provider/conflict-check",
    method: "POST",
    inventoryPath: "POST /api/auth/provider/conflict-check",
    why: "provider conflict check — auth bootstrap",
    actor: "member",
    allowedStates: ALL_LIFECYCLE,
    allowedAction: "provider_conflict_check",
    dataMutationEffect: "read/check only",
  },
  {
    match: (p) => p === "/api/auth/provider/link/complete",
    method: "POST",
    inventoryPath: "POST /api/auth/provider/link/complete",
    why: "security recovery provider link complete",
    actor: "member",
    allowedStates: ALL_LIFECYCLE,
    allowedAction: "provider_link_complete",
    dataMutationEffect: "links auth provider; does not restore product access",
  },
  {
    match: (p) => p === "/api/auth/provider/link/start",
    method: "POST",
    inventoryPath: "POST /api/auth/provider/link/start",
    why: "security recovery provider link start",
    actor: "member",
    allowedStates: ALL_LIFECYCLE,
    allowedAction: "provider_link_start",
    dataMutationEffect: "starts link flow; no lifecycle change",
  },
  {
    match: (p) => /^\/api\/me\/auth-providers\/[^/]+$/.test(p),
    method: "DELETE",
    inventoryPath: "DELETE /api/me/auth-providers/[provider]",
    why: "security recovery provider unlink",
    actor: "member",
    allowedStates: ALL_LIFECYCLE,
    allowedAction: "provider_unlink",
    dataMutationEffect: "unlinks provider; does not clear suspend/block/withdraw",
  },
  {
    match: (p) => p === "/api/support/cases/open",
    method: "POST",
    inventoryPath: "POST /api/support/cases/open",
    why: "support appeal — restricted user contact",
    actor: "member",
    allowedStates: ALL_LIFECYCLE,
    allowedAction: "support_open",
    dataMutationEffect: "opens support case; does not restore product access",
  },
  {
    match: (p) => {
      if (p === "/api/support/cases/open") return false;
      return /^\/api\/support\/cases\/[^/]+$/.test(p);
    },
    method: "POST",
    inventoryPath: "POST /api/support/cases/[caseId]",
    why: "support appeal — restricted user case message",
    actor: "member",
    allowedStates: ALL_LIFECYCLE,
    allowedAction: "support_case_message",
    dataMutationEffect: "writes support case traffic; does not restore product access",
  },
  {
    /**
     * Owner 승인 2026-11-01 「설계대로 구현」 — docs/audit/presence-write-gate-exempt-design-2026-11-01.md.
     * 12초 하트비트마다 쓰기 검사 DB 함수 1회(하루 약 5,300)를 없앤다. 차단·탈퇴는 로그인 금지·세션 회수라
     * 라우트 로그인 확인에서 막히고, 정지 회원은 로그인·열람 허용 상태라 접속 표시만 기록된다.
     */
    match: (p) => p === "/api/community-messenger/presence",
    method: "POST",
    inventoryPath: "POST /api/community-messenger/presence",
    why: "self presence heartbeat — own presence row only, no product data",
    actor: "member",
    allowedStates: ALL_LIFECYCLE,
    allowedAction: "presence_heartbeat",
    dataMutationEffect: "upserts the caller's own presence snapshot row; no product write, no lifecycle change",
  },
];

/** Inventory EXEMPT count Owner contract (exact 14 — presence 2026-11-01). */
/** 2026-11-08: 14 → 16 — PC QR 로그인 start·approve (Owner 「그래 만들어」 · 인증 잠금 트리거 2) */
export const MEMBER_MUTATION_EXEMPT_INVENTORY_COUNT = 16;

export function isMemberMutationExemptPath(pathname: string): boolean {
  const p = normalizeApiPath(pathname);
  return MEMBER_MUTATION_EXEMPT_RULES.some((r) => r.match(p));
}

export function findMemberMutationExemptRule(pathname: string) {
  const p = normalizeApiPath(pathname);
  return MEMBER_MUTATION_EXEMPT_RULES.find((r) => r.match(p)) ?? null;
}

export function isNonMemberMutationPath(pathname: string): boolean {
  const p = normalizeApiPath(pathname);
  if (p.startsWith("/api/admin/")) return true;
  if (p.startsWith("/api/cron/")) return true;
  if (p.includes("/webhooks/")) return true;
  if (p.includes("/test-login") || p.includes("/test-logout")) return true;
  // C8 진입 계측 수집 — 회원 행위 아님, DB 미사용 (app/api/telemetry/entry/route.ts).
  if (p.startsWith("/api/telemetry/")) return true;
  /**
   * Amendment 2026-12-01 (`write-gate-nonproduct-exempt-design-2026-12-01.md`) — 광고 기록 2개. 회원 데이터를 만들거나
   * 바꾸지 않는다(비로그인 방문자와 같은 기록). 정확한 경로만.
   */
  if (NON_MEMBER_RECORD_POST_PATHS.has(p)) return true;
  if (
    p.startsWith("/api/platform-popup/events") ||
    p.startsWith("/api/platform-popup/suppress") ||
    p.startsWith("/api/platform-promotion") ||
    p.includes("/increment-view")
  ) {
    return true;
  }
  return false;
}

/** Amendment 2026-12-01 — 회원 쓰기가 아닌 기록 POST (정확한 경로) */
export const NON_MEMBER_RECORD_POST_PATHS: ReadonlySet<string> = new Set([
  "/api/launch-intro/events",
  "/api/feed-ads/events",
]);

/**
 * Amendment 2026-12-01 — 회원 데이터를 바꾸지 않는 POST(본문을 보내려고 POST 를 쓰는 읽기 2개 + 로그인 회원 성능 기록 1개).
 * 쓰기 관문(P0-R3, DB 재확인)이 아니라 GET 과 같은 읽기 관문(P2-6, 토큰 클레임 우선 — 차단·탈퇴 403)을 적용한다
 * (`enforce-api-member-read-policy.ts`). 성능 기록은 로그인이 필요해 차단·탈퇴 회원의 가짜 기록을 막으려고 여기 둔다. 정확한 경로만.
 */
export const MEMBER_READ_VIA_POST_PATHS: ReadonlySet<string> = new Set([
  "/api/community-messenger/trade-chat-list-meta",
  "/api/posts/listing-visibility",
  "/api/community-messenger/monitoring/events",
]);

export function isMemberReadViaPostPath(pathname: string): boolean {
  return MEMBER_READ_VIA_POST_PATHS.has(normalizeApiPath(pathname));
}

export function normalizeApiPath(pathname: string): string {
  const raw = String(pathname ?? "").trim() || "/";
  if (!raw.startsWith("/")) return `/${raw}`;
  return raw.length > 1 && raw.endsWith("/") ? raw.slice(0, -1) : raw;
}

/**
 * Classify an API mutation path for member-lifecycle enforcement.
 * Inventory CLASS DENY ↔ action PRODUCT_WRITE.
 */
export function resolveMemberActionClassForApiMutation(pathname: string): MemberActionClass {
  const p = normalizeApiPath(pathname);
  if (!p.startsWith("/api/")) return "NON_MEMBER";
  if (isNonMemberMutationPath(p)) return "NON_MEMBER";
  /**
   * Amendment 2026-12-01 — 회원 데이터를 바꾸지 않는 POST 3개(읽기 2·성능 기록 1)는 쓰기가 아니다(쓰기 관문 안 함). 대신 읽기 관문(P2-6)이 GET 과 같이 맡는다.
   * `isNonMemberMutationPath` 에 넣지 않는다 — 그 목록은 읽기 관문에서도 빠지는 목록이라 차단 회원 읽기가 열린다.
   */
  if (isMemberReadViaPostPath(p)) return "NON_MEMBER";
  if (isMemberMutationExemptPath(p)) return "EXEMPT";
  return "PRODUCT_WRITE";
}

export function resolveMemberMutationPolicyClass(pathname: string): MemberMutationPolicyClass {
  const action = resolveMemberActionClassForApiMutation(pathname);
  if (action === "NON_MEMBER") return "NON_MEMBER";
  if (action === "EXEMPT") return "EXEMPT";
  // PRODUCT_WRITE / IDENTITY mutation surfaces → DENY when restricted (ACTIVE allow at runtime).
  return "DENY";
}

export type MemberActionDecision =
  | { ok: true }
  | {
      ok: false;
      status: 403 | 503;
      code:
        | "account_blocked"
        | "account_withdrawn"
        | "member_product_write_denied"
        | "account_state_unavailable";
      messageKo: string;
    };

/**
 * Central decision for a resolved member profile + action class.
 * Null/missing profile is not ACTIVE — DENY (P0-R3 fail-closed).
 * UNKNOWN lifecycle is DENY.
 */
export function assertMemberProductAction(
  profile: MemberAccountProfileLike | null | undefined,
  action: MemberActionClass
): MemberActionDecision {
  if (action === "NON_MEMBER" || action === "EXEMPT" || action === "IDENTITY") {
    return { ok: true };
  }
  if (!profile) {
    return {
      ok: false,
      status: MEMBER_ACCOUNT_STATE_UNAVAILABLE.status,
      code: MEMBER_ACCOUNT_STATE_UNAVAILABLE.code,
      messageKo: MEMBER_ACCOUNT_STATE_UNAVAILABLE.messageKo,
    };
  }
  const lifecycle = resolveMemberAccountLifecycle(profile);
  if (lifecycle === "unknown") {
    return {
      ok: false,
      status: MEMBER_ACCOUNT_STATE_UNAVAILABLE.status,
      code: MEMBER_ACCOUNT_STATE_UNAVAILABLE.code,
      messageKo: MEMBER_ACCOUNT_STATE_UNAVAILABLE.messageKo,
    };
  }
  // PRODUCT_WRITE — blocked/withdrawn also fail login elsewhere; still deny write here.
  const loginDenied = resolveLoginDeniedForMemberAccount(profile);
  if (loginDenied) {
    return {
      ok: false,
      status: 403,
      code: loginDenied.code,
      messageKo: loginDenied.messageKo,
    };
  }
  if (isProductWriteDeniedMemberAccount(profile)) {
    return {
      ok: false,
      status: 403,
      code: "member_product_write_denied",
      messageKo: MEMBER_ACCOUNT_WRITE_DENIED_MESSAGE,
    };
  }
  return { ok: true };
}

export const MEMBER_PRODUCT_WRITE_HTTP = {
  status: 403 as const,
  code: "member_product_write_denied" as const,
};
