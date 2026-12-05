import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { MypageSummaryTrust } from "@/lib/mypage/mypage-summary-types";

/**
 * 2026-12-06 수정 D (Owner 「1·2·3번 구현 승인」) — 내정보 요약·홈 회원 카드 숫자를 DB 함수 1번으로.
 * `member_home_summary_counts` 는 지금 로더와 같은 조건·같은 상한으로 개수만 돌려준다
 * (대응표: `supabase/migrations/20271206200100_member_home_summary_counts.sql` 머리).
 * null = 함수 없음(적용 전)·오류·모양 다름 → 호출부는 지금 경로(목적지 화면 함수)로 계산한다.
 */
export const MEMBER_HOME_SUMMARY_COUNTS_RPC = "member_home_summary_counts";

export const MEMBER_HOME_SUMMARY_COUNT_FIELDS = [
  "salesActiveCount",
  "favoritesCount",
  "offersReceivedPending",
  "communityPostsCount",
  "neighborFollowCount",
  "storeOrdersActiveCount",
  "pointsBalance",
  "couponsAvailableCount",
  "giftCertificatesOwned",
] as const;

export type MemberHomeSummaryCountField = (typeof MEMBER_HOME_SUMMARY_COUNT_FIELDS)[number];
export type MemberHomeSummaryRpcField = MemberHomeSummaryCountField | "trust";

/** 고른 칸만 들어 있다. `trust: null` = 회원 행 없음(지금 경로의 「확인 불가」와 같음) */
export type MemberHomeSummaryCounts = Partial<Record<MemberHomeSummaryCountField, number>> & {
  trust?: MypageSummaryTrust | null;
};

/** 함수가 없을 때(적용 전) 매번 실패 호출하지 않게 — 이 시각까지 건너뜀 */
let missingUntilMs = 0;
const MISSING_RETRY_MS = 5 * 60_000;

export function resetMemberHomeSummaryCountsMissingForTests(): void {
  missingUntilMs = 0;
}

function toCount(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

function toNullableNumber(v: unknown): number | null | undefined {
  if (v === null) return null;
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

export async function loadMemberHomeSummaryCounts(
  sb: SupabaseClient,
  userId: string,
  fields: readonly MemberHomeSummaryRpcField[]
): Promise<MemberHomeSummaryCounts | null> {
  const uid = userId.trim();
  if (!uid || fields.length === 0) return null;
  if (Date.now() < missingUntilMs) return null;
  try {
    const { data, error } = await sb.rpc(MEMBER_HOME_SUMMARY_COUNTS_RPC, { p_user: uid, p_fields: [...fields] });
    if (error) {
      const code = String((error as { code?: unknown }).code ?? "");
      const msg = String(error.message ?? "").toLowerCase();
      if (code === "PGRST202" || code === "42883" || msg.includes("could not find the function")) {
        missingUntilMs = Date.now() + MISSING_RETRY_MS;
      }
      return null;
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) return null;
    const o = data as Record<string, unknown>;
    const out: MemberHomeSummaryCounts = {};
    for (const f of fields) {
      if (f === "trust") {
        const t = o.trust;
        if (t === null) {
          out.trust = null;
          continue;
        }
        if (!t || typeof t !== "object") return null;
        const ts = toNullableNumber((t as Record<string, unknown>).trust_score);
        const ms = toNullableNumber((t as Record<string, unknown>).manner_score);
        if (ts === undefined || ms === undefined) return null;
        out.trust = { trust_score: ts, manner_score: ms };
        continue;
      }
      const n = toCount(o[f]);
      if (n === null) return null;
      out[f] = n;
    }
    return out;
  } catch {
    return null;
  }
}
