/**
 * 광고 이력 표 서버 읽기 (광고 설계 v4 6-11 · 읽기 전용 · service role).
 * 감사 기록(audit_logs)에서 광고 기록 이름만 — 색인 `audit_logs_target_idx (target_type, target_id, created_at)` ·
 * `audit_logs_created_at_idx` 를 타는 조건(target_type IN · created_at 정렬)으로 한 쪽씩 읽고 건수는 DB 가 센다(count exact).
 * 관리자 이름(profiles)·광고 이름(원장 한 번)은 이 쪽 행만 푼다. 깊은 쪽(2,000건 넘게)은 막는다.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ADS_CONSOLE_AUDIT_TARGET_TYPES, loadAdsConsoleRows } from "@/lib/admin/ads-console/server/load-ads-console";
import { adsConsoleHistoryVerb } from "@/lib/admin/ads-console/display";
import type { AdsConsoleKindGroup, AdsConsoleRow } from "@/lib/admin/ads-console/types";
import {
  AD_HISTORY_MAX_WINDOW,
  adHistoryActionFilter,
  adHistoryChanges,
  adHistoryDidOfVerb,
  adHistoryKindOfTarget,
  adHistoryReason,
  adHistoryTargetTypesOfGroup,
  type AdHistoryDid,
  type AdHistoryRow,
} from "@/lib/admin/ads-history/admin-action-history";

export type AdHistoryQuery = {
  group: AdsConsoleKindGroup | null;
  did: Exclude<AdHistoryDid, "other"> | null;
  limit: number;
  offset: number;
};

export type AdHistoryPage = { rows: AdHistoryRow[]; total: number; limit: number; offset: number };

type AuditRow = {
  id: string;
  created_at: string;
  action: string;
  actor_id: string | null;
  target_type: string;
  target_id: string;
  before_json: unknown;
  after_json: unknown;
};

/** 원장 행을 감사 기록 id(원천 id · 연결 신청/캠페인 id)로 찾는 표 */
function indexLedger(rows: readonly AdsConsoleRow[]): Map<string, AdsConsoleRow> {
  const m = new Map<string, AdsConsoleRow>();
  for (const r of rows) {
    for (const id of [r.id, r.linkedRequestId, r.linkedCampaignId]) {
      if (id && !m.has(id)) m.set(id, r);
    }
  }
  return m;
}

export async function loadAdminActionHistoryPage(sb: SupabaseClient, q: AdHistoryQuery): Promise<AdHistoryPage> {
  if (q.offset + q.limit > AD_HISTORY_MAX_WINDOW) throw new Error("page_too_deep");
  const targetTypes = adHistoryTargetTypesOfGroup(q.group, ADS_CONSOLE_AUDIT_TARGET_TYPES);
  if (!targetTypes.length) return { rows: [], total: 0, limit: q.limit, offset: q.offset };

  let query = sb
    .from("audit_logs")
    .select("id, created_at, action, actor_id, target_type, target_id, before_json, after_json", { count: "exact" })
    .in("target_type", targetTypes);
  if (q.did) {
    const f = adHistoryActionFilter(q.did);
    query = query.or(f.or);
    for (const pat of f.notIlike) query = query.not("action", "ilike", pat);
  }
  const { data, error, count } = await query
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(q.offset, q.offset + q.limit - 1);
  if (error) throw new Error(error.message || "audit_read_failed");
  const audits = (data ?? []) as AuditRow[];

  // 관리자 이름 — 이 쪽 처리자만 한 번에
  const actorIds = [...new Set(audits.map((a) => a.actor_id).filter((v): v is string => Boolean(v)))];
  const names = new Map<string, string>();
  const [profiles, ledger] = await Promise.all([
    actorIds.length ? sb.from("profiles").select("id, nickname").in("id", actorIds) : Promise.resolve({ data: [] }),
    // 광고 이름 — 원장 한 번 (삭제됨 포함). 실패해도 표는 보인다(이름 칸만 「확인 못 함」).
    audits.length
      ? loadAdsConsoleRows(sb, {}).catch((e: unknown) => {
          console.error("[ads-history] ledger names failed", e instanceof Error ? e.message.slice(0, 160) : e);
          return null;
        })
      : Promise.resolve(null),
  ]);
  for (const p of ((profiles as { data?: unknown }).data ?? []) as Array<{ id?: string; nickname?: string | null }>) {
    if (p.id && p.nickname) names.set(String(p.id), String(p.nickname));
  }
  const byId = indexLedger(ledger?.rows ?? []);

  const rows: AdHistoryRow[] = audits.map((a) => {
    const verb = adsConsoleHistoryVerb(a.action);
    const hit = byId.get(String(a.target_id));
    const { changes, otherCount } = adHistoryChanges(a.before_json, a.after_json);
    return {
      id: String(a.id),
      at: String(a.created_at),
      actorId: a.actor_id ? String(a.actor_id) : null,
      actorName: a.actor_id ? (names.get(String(a.actor_id)) ?? null) : null,
      kind: hit?.kind ?? adHistoryKindOfTarget(a.target_type),
      adId: hit?.id ?? null,
      adName: hit?.title ?? null,
      action: String(a.action ?? ""),
      did: adHistoryDidOfVerb(verb),
      verb,
      changes,
      otherChangeCount: otherCount,
      reason: adHistoryReason(a.before_json, a.after_json),
    };
  });
  return { rows, total: count ?? rows.length, limit: q.limit, offset: q.offset };
}
