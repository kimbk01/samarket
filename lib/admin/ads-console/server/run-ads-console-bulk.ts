/**
 * 묶음 조치 실행 — 단건 조치(`runAdsConsoleAction`)를 한 건씩 차례로 부른다 (설계 v4 §5-1 「여러 개 한 번에」).
 * 최대 `ADS_CONSOLE_BULK_MAX` 건 · 다시 시도 없음 · 한 건이 실패해도 다음 건을 계속하고 행마다 결과를 돌려준다.
 * 판정·돈 계산·사유·감사는 단건과 같다(같은 함수).
 */
import "server-only";
import type { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { runAdsConsoleAction } from "@/lib/admin/ads-console/server/run-ads-console-action";
import type { AdsConsoleActionPayload } from "@/lib/admin/ads-console/server/dispatch-ads-console-action";
import {
  ADS_CONSOLE_BULK_MAX,
  adsConsoleBulkPayload,
  type AdsConsoleBulkAction,
  type AdsConsoleBulkItem,
  type AdsConsoleBulkResult,
} from "@/lib/admin/ads-console/bulk-actions";
import type { AdminAdDeleteFault } from "@/lib/admin/ads-delete/admin-ad-delete-contract";
import type { AdsConsoleLockedDomain } from "@/lib/admin/ads-console/domain-lock";

export type AdsConsoleSingleRunner = (
  req: NextRequest,
  ctx: Parameters<typeof runAdsConsoleAction>[1]
) => Promise<Response>;

export async function runAdsConsoleBulk(
  req: NextRequest,
  ctx: {
    sb: SupabaseClient;
    adminUserId: string;
    action: AdsConsoleBulkAction;
    items: readonly AdsConsoleBulkItem[];
    reason: string;
    fault: AdminAdDeleteFault | null;
    lang: "ko" | "en";
    /** 범위판 범위 — 건마다 단건 조치가 검사(범위 밖 건 = 그 행만 out_of_scope 실패 · 나머지는 계속) */
    scope?: AdsConsoleLockedDomain | null;
  },
  runOne: AdsConsoleSingleRunner = runAdsConsoleAction
): Promise<AdsConsoleBulkResult[]> {
  const payload = adsConsoleBulkPayload(ctx.action, { reason: ctx.reason, fault: ctx.fault, lang: ctx.lang }) as AdsConsoleActionPayload;
  const results: AdsConsoleBulkResult[] = [];
  for (const item of ctx.items.slice(0, ADS_CONSOLE_BULK_MAX)) {
    try {
      const res = await runOne(req, {
        sb: ctx.sb,
        adminUserId: ctx.adminUserId,
        kind: item.kind,
        id: item.id,
        action: ctx.action,
        scope: ctx.scope ?? null,
        payload: {
          ...payload,
          ...(item.expectedLifecycle && item.expectedUpdatedAt
            ? { expectedLifecycle: item.expectedLifecycle, expectedUpdatedAt: item.expectedUpdatedAt }
            : {}),
        },
      });
      const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      const ok = res.ok && j.ok === true;
      results.push({
        kind: item.kind,
        id: item.id,
        ok,
        status: res.status,
        error: ok ? null : typeof j.error === "string" ? j.error : `http_${res.status}`,
        reasonKey: typeof j.reasonKey === "string" ? j.reasonKey : null,
      });
    } catch (e) {
      console.error("[ads-console bulk] item failed", item.kind, e instanceof Error ? e.message : e);
      results.push({ kind: item.kind, id: item.id, ok: false, status: 500, error: "action_failed", reasonKey: null });
    }
  }
  return results;
}
