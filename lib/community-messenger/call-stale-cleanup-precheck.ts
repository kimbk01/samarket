/**
 * 통화 정리 예약 작업 미리 확인 (2026-12-01 · Owner 「구현 승인」)
 * 분석서: docs/audit/supabase-request-surge-2026-11-18/call-stale-cleanup-idle-skip-impact-2026-12-01.md
 *
 * 정리 두 함수(진행 `active` CUT1 · 울림 `ringing` CUT2)는 그 상태의 행이 없으면 아무 일도 하지 않는다.
 * 그래서 두 상태 중 1행이라도 있는지만 먼저 읽고, **확실히 0행일 때만** 건너뛴다.
 * 읽기 오류·응답 이상은 「있음」으로 본다(지금처럼 정리 실행 — 건너뛰어 놓치는 일이 없게).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

/** 정리 함수들이 보는 상태와 같은 두 값 — 바꾸면 두 정리 함수의 조회 조건도 함께 본다 */
export const CALL_STALE_CLEANUP_LIVE_STATUSES = ["active", "ringing"] as const;

export async function hasLiveCallSessionsForStaleCleanup(sb: SupabaseClient<any> | null): Promise<boolean> {
  if (!sb) return true;
  try {
    const { data, error } = await (sb as any)
      .from("community_messenger_call_sessions")
      .select("id")
      .in("status", [...CALL_STALE_CLEANUP_LIVE_STATUSES])
      .limit(1);
    if (error || !Array.isArray(data)) return true;
    return data.length > 0;
  } catch {
    return true;
  }
}
