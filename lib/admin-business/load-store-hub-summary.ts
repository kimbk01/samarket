/**
 * 매장 허브 요약 카드 (§3 공통 연결표) — 읽기 전용 집계.
 * 사장님 회원 · 매장 광고 · 캐시·코인 · 수수료 · 문의 · 작업 기록 최근 5건.
 * 수수료(S5·G · 2026-11-30): 이번 달 = `store_commission_breakdown` 한 행(정산 원장과 같은 SQL·같은 기간),
 * 미납 = `store_cash_position`, 지금 요율·다음 일정 = `store_fee_relief_schedule`. TS 에서 금액을 더하지 않는다.
 * 쓰기 권위는 각 공통 화면 API — 여기서는 요약만 만든다. 실패한 항목은 null (0 으로 위장하지 않음).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { labelFromDisplayAndUsername } from "@/lib/users/user-label";
import { manilaDateKey } from "@/lib/admin/metrics/manila-period";
import {
  BUSINESS_CASH_ACCOUNTS_TABLE,
  BUSINESS_CASH_CHARGE_REQUESTS_TABLE,
  STORE_ECONOMIC_POINT_ACCOUNTS_TABLE,
} from "@/lib/stores/advertising/canonical-business-cash-contract";
import { STORE_SPONSORED_CAMPAIGN_TABLE } from "@/lib/stores/advertising/delivery-ad-domain";
import { loadStoreCommissionBreakdown } from "@/lib/stores/commission/load-store-commission-ledger";
import { resolveStoreCommissionPeriod } from "@/lib/stores/commission/store-commission-ledger-query";
import { loadOpenSaleFeeTotalsFromCashPosition } from "@/lib/stores/owner-finance-recent-window";
import { loadFeeReliefSchedule } from "@/lib/stores/fee-relief/fee-relief.server";

import type {
  StoreHubAuditEntry,
  StoreHubReliefRef,
  StoreHubSummary,
} from "@/lib/admin-business/store-hub-summary-types";
import type { FeeReliefRef } from "@/lib/stores/fee-relief/fee-relief-contract";

export type { StoreHubAuditEntry, StoreHubSummary };

function toHubRelief(r: FeeReliefRef): StoreHubReliefRef {
  return {
    id: r.id,
    nameKo: r.nameKo,
    nameEn: r.nameEn,
    kind: r.kind,
    reliefFeePercent: r.reliefFeePercent,
    startsAt: r.startsAt,
    endsAt: r.endsAt,
  };
}

const PENDING_AD_STATUSES = ["SUBMITTED", "UNDER_REVIEW"] as const;

/** Asia/Manila 기준 이번 달 1일 00:00 (UTC ISO). */
export function manilaMonthStartIso(now: Date = new Date()): string {
  const ym = (manilaDateKey(now.toISOString()) ?? now.toISOString()).slice(0, 7);
  return new Date(`${ym}-01T00:00:00+08:00`).toISOString();
}

function n(v: unknown): number {
  const x = Number(v);
  return Number.isFinite(x) ? Math.trunc(x) : 0;
}

/** audit after_json 의 사유 (reason / action_memo / memo) — 운영자 표시용. */
export function auditReasonFromAfterJson(after: unknown): string | null {
  if (!after || typeof after !== "object" || Array.isArray(after)) return null;
  const o = after as Record<string, unknown>;
  for (const k of ["reason", "action_memo", "memo"]) {
    const v = o[k];
    if (typeof v === "string" && v.trim()) return v.trim().slice(0, 200);
  }
  return null;
}

/** 관리자·사용자 id → 표시 이름 (실패 시 빈 맵 — UUID 를 이름으로 쓰지 않는다). */
export async function loadActorLabels(
  sb: SupabaseClient,
  ids: readonly string[]
): Promise<Map<string, string>> {
  const uniq = [...new Set(ids.map((x) => String(x ?? "").trim()).filter(Boolean))];
  const out = new Map<string, string>();
  if (uniq.length === 0) return out;
  const { data, error } = await sb
    .from("profiles")
    .select("id, display_name, nickname, username")
    .in("id", uniq.slice(0, 500));
  if (error || !data) return out;
  for (const p of data as Array<Record<string, unknown>>) {
    const display = String(p.display_name ?? p.nickname ?? "").trim();
    const username = String(p.username ?? "").trim();
    const label = labelFromDisplayAndUsername(display, username).trim();
    if (label) out.set(String(p.id), label);
  }
  return out;
}

export async function loadStoreHubSummary(
  sb: SupabaseClient,
  storeId: string,
  ownerUserId: string | null
): Promise<StoreHubSummary> {
  const sid = storeId.trim();
  const oid = String(ownerUserId ?? "").trim();
  // S5 — 정산 화면 기본 기간과 같은 「이번 달」 (부과 시각 [from, to) · PHT)
  const month = resolveStoreCommissionPeriod("this_month", null, null);
  const monthFromIso = month.fromIso ?? manilaMonthStartIso();
  const monthToIso = month.toIso ?? new Date().toISOString();

  const [
    profRes,
    sanctionRes,
    adsActiveRes,
    adsPendingRes,
    cashRes,
    chargesRes,
    coinRes,
    monthFeeRes,
    outstandingRes,
    reviewReqRes,
    inqOpenRes,
    inqTotalRes,
    auditRes,
    scheduleRes,
  ] = await Promise.all([
    oid
      ? sb.from("profiles").select("status, deleted_at").eq("id", oid).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    oid
      ? sb
          .from("user_moderation_events")
          .select("action, created_at", { count: "exact" })
          .eq("user_id", oid)
          .in("action", ["warn", "suspend", "ban"])
          .order("created_at", { ascending: false })
          .limit(1)
      : Promise.resolve({ data: [], error: null, count: 0 }),
    sb
      .from(STORE_SPONSORED_CAMPAIGN_TABLE)
      .select("id", { count: "exact", head: true })
      .eq("store_id", sid)
      .eq("lifecycle_status", "ACTIVE"),
    sb
      .from(STORE_SPONSORED_CAMPAIGN_TABLE)
      .select("id", { count: "exact", head: true })
      .eq("store_id", sid)
      .in("lifecycle_status", [...PENDING_AD_STATUSES]),
    sb.from(BUSINESS_CASH_ACCOUNTS_TABLE).select("balance_minor").eq("store_id", sid).maybeSingle(),
    sb
      .from(BUSINESS_CASH_CHARGE_REQUESTS_TABLE)
      .select("id", { count: "exact", head: true })
      .eq("store_id", sid)
      .eq("status", "PENDING"),
    sb.from(STORE_ECONOMIC_POINT_ACCOUNTS_TABLE).select("balance").eq("store_id", sid).maybeSingle(),
    // S5 — 이번 달 수수료 = 정산 원장과 같은 SQL 합계 한 행 (TS 에서 행을 더하지 않는다)
    loadStoreCommissionBreakdown(sb, { storeIds: [sid], fromIso: monthFromIso, toIso: monthToIso, group: "store" }).then(
      (rows) => ({ rows, error: null as string | null }),
      (e: unknown) => ({ rows: [], error: e instanceof Error ? e.message : "breakdown_failed" })
    ),
    // S4 — 미납 합계·건수 = SQL `store_cash_position` (미납 전체, 행 상한 없음)
    loadOpenSaleFeeTotalsFromCashPosition(sb, sid),
    sb
      .from("store_sale_fee_obligations")
      .select("id", { count: "exact", head: true })
      .eq("store_id", sid)
      .eq("adjustment_status", "review_required"),
    sb
      .from("store_inquiries")
      .select("id", { count: "exact", head: true })
      .eq("store_id", sid)
      .eq("status", "open"),
    sb.from("store_inquiries").select("id", { count: "exact", head: true }).eq("store_id", sid),
    sb
      .from("audit_logs")
      .select("id, action, actor_type, actor_id, after_json, created_at")
      .eq("target_type", "store")
      .eq("target_id", sid)
      .order("created_at", { ascending: false })
      .limit(5),
    loadFeeReliefSchedule(sb, sid),
  ]);

  const owner: StoreHubSummary["owner"] = oid
    ? {
        status: profRes.error
          ? null
          : (profRes.data as { deleted_at?: string | null } | null)?.deleted_at
            ? "withdrawn"
            : String((profRes.data as { status?: string | null } | null)?.status ?? "").trim() || "active",
        sanctionCount: sanctionRes.error ? null : n((sanctionRes as { count?: number | null }).count),
        lastSanction: (() => {
          const row = (sanctionRes.data as Array<{ action?: string; created_at?: string }> | null)?.[0];
          return row?.action ? { action: row.action, createdAt: String(row.created_at ?? "") } : null;
        })(),
      }
    : null;

  const ads =
    adsActiveRes.error || adsPendingRes.error
      ? null
      : { active: n(adsActiveRes.count), pending: n(adsPendingRes.count) };

  const cash =
    cashRes.error && chargesRes.error
      ? null
      : {
          balanceMinor: cashRes.error
            ? null
            : n((cashRes.data as { balance_minor?: unknown } | null)?.balance_minor),
          pendingCharges: chargesRes.error ? null : n(chargesRes.count),
        };

  const coin = coinRes.error
    ? null
    : { balance: n((coinRes.data as { balance?: unknown } | null)?.balance) };

  const monthRow = monthFeeRes.error ? null : monthFeeRes.rows.find((r) => r.bucket === sid) ?? monthFeeRes.rows[0] ?? null;
  const commission: StoreHubSummary["commission"] =
    monthFeeRes.error || !outstandingRes.ok || reviewReqRes.error
      ? null
      : {
          monthFromIso,
          monthToIso,
          // 행이 없으면 그 기간 부과가 없는 것 (SQL 이 0 행) — 0
          monthChargedMinor: monthRow?.feeChargedMinor ?? 0,
          monthNetMinor: monthRow?.netCommissionMinor ?? 0,
          monthStandardFeeMinor: monthRow?.standardFeeMinor ?? 0,
          monthReliefMinor: monthRow?.reliefMinor ?? 0,
          monthNetReliefMinor: monthRow?.netReliefMinor ?? 0,
          outstandingMinor: outstandingRes.outstandingMinor,
          outstandingCount: outstandingRes.openCount ?? 0,
          reviewRequired: n(reviewReqRes.count),
        };

  const feeSchedule: StoreHubSummary["feeSchedule"] = scheduleRes.ok
    ? {
        normalFeePercent: scheduleRes.value.normalFeePercent,
        current: scheduleRes.value.current ? toHubRelief(scheduleRes.value.current) : null,
        upcoming: scheduleRes.value.upcoming.map((u) => ({
          from: u.from,
          relief: u.relief ? toHubRelief(u.relief) : null,
        })),
      }
    : null;

  const inquiries =
    inqOpenRes.error || inqTotalRes.error
      ? null
      : { open: n(inqOpenRes.count), total: n(inqTotalRes.count) };

  let recentAudit: StoreHubAuditEntry[] | null = null;
  if (!auditRes.error) {
    const rows = (auditRes.data ?? []) as Array<Record<string, unknown>>;
    const labels = await loadActorLabels(
      sb,
      rows.map((r) => String(r.actor_id ?? ""))
    );
    recentAudit = rows.map((r) => ({
      id: String(r.id ?? ""),
      action: String(r.action ?? ""),
      actorType: String(r.actor_type ?? ""),
      actorLabel: labels.get(String(r.actor_id ?? "")) ?? null,
      reason: auditReasonFromAfterJson(r.after_json),
      createdAt: String(r.created_at ?? ""),
    }));
  }

  return { owner, ads, cash, coin, commission, feeSchedule, inquiries, recentAudit };
}
