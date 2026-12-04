/**
 * 전체 광고 목록 모델 — 원장 행(DB `admin_ads_ledger_rows`) + 홈 배너(admin_settings `home_layout` banners[]) 합치기 ·
 * 거름 · 광고 현황 집계 (설계 §4 「광고 현황」「전체 광고」 · impl-spec §3 list).
 * 순수 함수 (서버·시험 공용). DB 읽기는 `server/load-ads-console.ts`.
 */
import { pickByLanguage } from "@/lib/i18n/pick-by-language";
import { isAdsLedgerKind } from "@/lib/admin/ads-ledger/ad-ledger-presentation";
import type { HomeBannerConfig } from "@/lib/home/home-layout-contract";
import {
  ADS_CONSOLE_KIND_GROUP,
  adsConsoleAdvertiserClassOf,
  adsConsoleCurrencyOf,
  adsConsoleDomainOfLedgerRow,
  adsConsoleStatusOfLedgerTab,
} from "@/lib/admin/ads-console/kinds";
import { isAdsConsoleAwaitingApproval } from "@/lib/admin/ads-console/action-matrix";
import { ADS_CONSOLE_STATUS_GROUP_MEMBERS } from "@/lib/admin/ads-console/types";
import type {
  AdsConsoleAdvertiserClass,
  AdsConsoleCurrency,
  AdsConsoleDomain,
  AdsConsoleKindGroup,
  AdsConsoleListFilter,
  AdsConsoleRow,
  AdsConsoleStatus,
} from "@/lib/admin/ads-console/types";

const str = (v: unknown): string | null => {
  const s = v == null ? "" : String(v).trim();
  return s ? s : null;
};
const num = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** 원장 ended_reason — 이벤트 INLINE 피드 배너는 앱에 나오지 않는다 */
export const ADS_CONSOLE_EVENT_INLINE_NOT_SERVED = "event_inline_not_served" as const;

/** 원장 행에서 함께 들고 다니는 원천 칸 (조치 판정용) */
export type AdsConsoleRowWithSource = AdsConsoleRow & { family: string | null };

/** 원장 한 행 → 목록 행. 모르는 종류(옛 함수 행)는 null. */
export function adsConsoleRowFromLedger(r: Record<string, unknown>, nowMs: number = Date.now()): AdsConsoleRowWithSource | null {
  if (!isAdsLedgerKind(r.kind)) return null;
  const kind = r.kind;
  const deleted = r.deleted === true;
  // 이벤트 INLINE 피드 배너는 앱 공개 후보에서 빠진다(lib/ads/feed-ad-campaigns-db.ts · 설계 v3 §6-3 이벤트 배너 = HERO 만).
  // 원장 함수가 「노출 중」으로 줘도 콘솔은 「종료 · 노출 안 함」으로 보인다(허위 노출 표시 금지).
  const notServed = kind === "feed_event" && !deleted;
  const status = notServed ? "ended" : adsConsoleStatusOfLedgerTab(str(r.status_tab), deleted);
  const endAt = str(r.end_at);
  const endMs = endAt ? Date.parse(endAt) : NaN;
  const expired =
    str(r.ended_reason) === "expired" || (status === "ended" && Number.isFinite(endMs) && endMs <= nowMs);
  return {
    kind,
    group: ADS_CONSOLE_KIND_GROUP[kind],
    id: String(r.source_id ?? ""),
    family: str(r.family),
    status,
    advertiserClass: adsConsoleAdvertiserClassOf(str(r.advertiser_type)),
    advertiserName: str(r.advertiser_name),
    advertiserId: str(r.advertiser_id),
    // 어드민 감사 6단계: 노출 위치가 TRADE·DELIVERY 하나뿐인 운영 팝업·당겨서 새로고침은 그 서비스
    domain: adsConsoleDomainOfLedgerRow(r),
    currency: adsConsoleCurrencyOf(str(r.pay_currency)),
    payAmount: num(r.pay_amount),
    payStatus: str(r.pay_status) ?? "none",
    refundAmount: num(r.refund_amount),
    title: str(r.title),
    imageUrl: str(r.image_url),
    destination: str(r.destination),
    locationKey: str(r.location_key),
    locationTarget: str(r.location_target),
    locationTargetName: str(r.location_target_name),
    startAt: str(r.start_at),
    endAt,
    impressions: num(r.impressions),
    clicks: num(r.clicks),
    pausedBy: str(r.paused_by),
    deleteKind: adsConsoleLedgerDeleteKind(kind, str(r.family), str(r.delete_kind)),
    linkedRequestId: str(r.linked_request_id),
    linkedCampaignId: str(r.linked_campaign_id),
    storeId: str(r.store_id),
    isSample: r.is_sample === true,
    expired: notServed ? false : expired,
    endedReason: notServed ? ADS_CONSOLE_EVENT_INLINE_NOT_SERVED : str(r.ended_reason),
    ops: notServed ? "ended" : str(r.ops),
    at: str(r.at),
  };
}

/**
 * 원장 삭제 종류 + 원장이 비워 둔 행의 삭제 종류 (원장 SQL 은 옛 원장 화면과 같은 값을 두고 여기서만 붙인다):
 * - 매장 팝업 신청(캠페인 만들기 전 · family popup_request) → `popup_owner_request` (`admin_ad_delete_extra` · 20271201140000)
 * - 인트로 = 소재 묶음 행만 남는다(옛 게시본 행은 원장에서 뺐다 · 20271201150000) → `intro_creative` (소재 삭제 · server/extra-delete.ts)
 */
export function adsConsoleLedgerDeleteKind(kind: string, family: string | null, ledgerDeleteKind: string | null): string | null {
  if (kind === "intro") return "intro_creative";
  if (ledgerDeleteKind) return ledgerDeleteKind;
  if (kind === "popup_owner" && family === "popup_request") return "popup_owner_request";
  return null;
}

/**
 * 검토 요청된 운영 팝업·당겨서 새로고침 → 승인 대기 (설계 §4 「승인 대기」 · 5-2 팝업 승인 ○ · 당겨서 새로고침 승인 ○ 검토).
 * 원장 함수는 운영자가 만든 검토 요청 캠페인을 초안(incomplete)으로 내보낸다(SQL 20271130210000 popup_cls) —
 * 캠페인 표의 검토 요청 id(`loadPopupReviewIds`)로 그 행만 승인 대기로 바꾼다. 다른 행·값은 그대로.
 */
export function applyPopupReviewPending<T extends AdsConsoleRow>(rows: readonly T[], reviewIds: ReadonlySet<string>): T[] {
  if (!reviewIds.size) return [...rows];
  return rows.map((r) =>
    (r.kind === "popup_admin" || r.kind === "ptr") && r.status === "draft" && reviewIds.has(r.id) ? { ...r, status: "pending" } : r
  );
}

/**
 * 홈 배너 상태 (DB 값: deletedAt · visible · startsAt · endsAt) — 삭제 표시 = 삭제됨 · 숨김 = 일시중지 ·
 * 시작 전 = 노출 예약 · 끝 지남 = 종료
 */
export function homeBannerStatus(
  b: Pick<HomeBannerConfig, "visible" | "startsAt" | "endsAt" | "deletedAt">,
  nowMs: number
): AdsConsoleStatus {
  if (b.deletedAt) return "deleted";
  const s = b.startsAt ? Date.parse(b.startsAt) : NaN;
  const e = b.endsAt ? Date.parse(b.endsAt) : NaN;
  if (Number.isFinite(e) && e <= nowMs) return "ended";
  if (!b.visible) return "paused";
  if (Number.isFinite(s) && s > nowMs) return "scheduled";
  return "live";
}

/** 홈 배너(원장 밖) → 목록 행. 운영 광고 · 앱 공통 · 무료. */
export function adsConsoleRowsFromHomeBanners(
  banners: readonly HomeBannerConfig[],
  nowMs: number = Date.now(),
  language: "ko" | "en" = "ko"
): AdsConsoleRowWithSource[] {
  // 자리 번호(locationTarget) = 앱에 나오는 배너 안에서의 순서 — 삭제 표시 배너는 번호 없음
  let liveIndex = 0;
  return banners.map((b) => {
    const status = homeBannerStatus(b, nowMs);
    const position = status === "deleted" ? null : String(++liveIndex);
    const e = b.endsAt ? Date.parse(b.endsAt) : NaN;
    const title = pickByLanguage(language, b.title?.ko || b.title?.en, b.title?.en || b.title?.ko) ?? "";
    return {
      kind: "home_banner" as const,
      group: "home_banner" as const,
      id: b.id,
      family: "home_banner",
      status,
      advertiserClass: "operator" as const,
      advertiserName: null,
      advertiserId: null,
      domain: "common" as const,
      currency: "free" as const,
      payAmount: null,
      payStatus: "none",
      refundAmount: null,
      title: title.trim() || null,
      imageUrl: b.imageUrl || null,
      destination: b.href || null,
      locationKey: "HOME_BANNER",
      locationTarget: position,
      locationTargetName: null,
      startAt: b.startsAt || null,
      endAt: b.endsAt || null,
      impressions: null,
      clicks: null,
      pausedBy: b.visible || status === "deleted" ? null : "admin",
      // 홈 배너 삭제 = 홈 구성 저장(판 번호 검사)에서 삭제 표시 → 삭제됨 목록 → 되살리기 / 영구 삭제 (server/extra-delete.ts)
      deleteKind: "home_banner",
      linkedRequestId: null,
      linkedCampaignId: null,
      storeId: null,
      isSample: false,
      expired: status === "ended" && Number.isFinite(e),
      ops: status === "deleted" ? (b.visible ? "live" : "paused") : status,
      at: b.startsAt || null,
    };
  });
}

const DAY_MS = 86_400_000;

/** 노출 중·예약 중 3일 안에 끝남 */
export function adsConsoleEndingSoon(row: Pick<AdsConsoleRow, "status" | "endAt">, nowMs: number): boolean {
  if (row.status !== "live" && row.status !== "scheduled") return false;
  const e = row.endAt ? Date.parse(row.endAt) : NaN;
  return Number.isFinite(e) && e > nowMs && e - nowMs <= 3 * DAY_MS;
}

/** 남은 날 (진행 중 행 · 끝 시각이 있을 때만) — 「13일 남음」. 하루 안이면 0. */
export function adsConsoleDaysLeft(row: Pick<AdsConsoleRow, "status" | "endAt">, nowMs: number): number | null {
  if (row.status !== "live" && row.status !== "scheduled" && row.status !== "paused") return null;
  const e = row.endAt ? Date.parse(row.endAt) : NaN;
  if (!Number.isFinite(e) || e <= nowMs) return null;
  return Math.floor((e - nowMs) / DAY_MS);
}

/** PHT 날짜(YYYY-MM-DD) → 그날 0시 UTC ms (잘못된 값 = NaN) */
function phtDayStartMs(day: string | null | undefined, addDays = 0): number {
  const s = String(day ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return NaN;
  const t = Date.parse(`${s}T00:00:00+08:00`);
  return Number.isFinite(t) ? t + addDays * DAY_MS : NaN;
}

/** 기간 거름 — 광고 기간 [시작, 끝]이 [from 0시, to 다음 날 0시) 와 겹치면 통과. 기간 값이 없는 쪽은 열린 끝으로 본다. */
export function adsConsolePeriodOverlaps(
  row: Pick<AdsConsoleRow, "startAt" | "endAt">,
  from: string | null | undefined,
  to: string | null | undefined
): boolean {
  const fromMs = phtDayStartMs(from);
  const toMs = phtDayStartMs(to, 1);
  if (!Number.isFinite(fromMs) && !Number.isFinite(toMs)) return true;
  const s = row.startAt ? Date.parse(row.startAt) : NaN;
  const e = row.endAt ? Date.parse(row.endAt) : NaN;
  if (Number.isFinite(toMs) && Number.isFinite(s) && s >= toMs) return false;
  if (Number.isFinite(fromMs) && Number.isFinite(e) && e < fromMs) return false;
  return true;
}

/** 거름 (광고주 구분 · 도메인 · 종류/종류 이름 · 상태 · 결제 단위 · 검색어 · 3일 안에 끝남) */
export function filterAdsConsoleRows<T extends AdsConsoleRow>(rows: readonly T[], f: AdsConsoleListFilter, nowMs: number = Date.now()): T[] {
  const q = String(f.q ?? "").trim().toLowerCase();
  return rows.filter((r) => {
    if (f.advertiserClass && r.advertiserClass !== f.advertiserClass) return false;
    if (f.domain && r.domain !== f.domain) return false;
    if (f.kind && r.kind !== f.kind) return false;
    if (f.group && r.group !== f.group) return false;
    if (f.status) {
      if (r.status !== f.status) return false;
    } else if (f.statusGroup) {
      if (!ADS_CONSOLE_STATUS_GROUP_MEMBERS[f.statusGroup].includes(r.status)) return false;
    } else if (r.status === "deleted") {
      // 삭제됨은 「삭제됨」 거름에서만
      return false;
    }
    if (f.currency && r.currency !== f.currency) return false;
    if (f.advertiser && r.advertiserId !== f.advertiser && r.storeId !== f.advertiser) return false;
    if (f.endingSoon && !adsConsoleEndingSoon(r, nowMs)) return false;
    if (!adsConsolePeriodOverlaps(r, f.periodFrom, f.periodTo)) return false;
    if (q) {
      const hay = [r.title, r.advertiserName, r.id, r.locationTargetName, r.destination]
        .map((x) => String(x ?? "").toLowerCase())
        .join(" ");
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

/** 정렬: 승인 대기 → 노출 중 → 예약 → 일시중지 → 초안 → 종료·반려 → 삭제됨, 같은 상태는 최근 것 위 */
const STATUS_ORDER: Record<AdsConsoleStatus, number> = {
  pending: 0,
  live: 1,
  scheduled: 2,
  paused: 3,
  draft: 4,
  ended: 5,
  rejected: 6,
  deleted: 7,
};

export function sortAdsConsoleRows<T extends AdsConsoleRow>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => {
    const s = STATUS_ORDER[a.status] - STATUS_ORDER[b.status];
    if (s !== 0) return s;
    const at = Date.parse(b.at ?? b.startAt ?? "") || 0;
    const bt = Date.parse(a.at ?? a.startAt ?? "") || 0;
    return at - bt;
  });
}

/** 광고 현황 집계 칸 (설계 8-1) */
export type AdsConsoleDashboard = {
  pending: number;
  live: number;
  liveByClass: Record<AdsConsoleAdvertiserClass, number>;
  endingSoon: number;
  /** 제재 중 = 광고 제한(제재 담당 표) — 이 모델에서는 null (화면이 제재 API 로 채운다) */
  monthPointIncome: number;
  /** Cash minor */
  monthCashIncome: number;
  monthPointRefund: number;
  monthCashRefund: number;
  /** 도메인 × 종류 이름 → 노출 중(예약 포함) 수 / 진행 중 전체 수(초안·승인 대기·예약·노출 중·일시중지) */
  grid: Record<AdsConsoleDomain, Partial<Record<AdsConsoleKindGroup, { active: number; total: number }>>>;
  sampleExcluded: number;
};

function monthStartManilaMs(nowMs: number): number {
  // PHT = UTC+8 — 이번 달 1일 00:00 PHT
  const pht = new Date(nowMs + 8 * 3_600_000);
  return Date.UTC(pht.getUTCFullYear(), pht.getUTCMonth(), 1) - 8 * 3_600_000;
}

/**
 * 광고 현황 집계. 수입 = 이번 달(PHT) 시작한 유료 광고의 결제 금액(보류·미결제·전액 환불 제외) · 환급 = 그 달 광고 환급액.
 * 원장 행 기준 근사(결제 시각 대신 노출 시작 시각) — 정확한 돈 기록은 「결제·환불 내역」.
 */
export function summarizeAdsConsole(
  rows: readonly AdsConsoleRow[],
  nowMs: number = Date.now(),
  advertiserClass?: AdsConsoleAdvertiserClass | null
): AdsConsoleDashboard {
  const monthStart = monthStartManilaMs(nowMs);
  const empty = (): Partial<Record<AdsConsoleKindGroup, { active: number; total: number }>> => ({});
  const out: AdsConsoleDashboard = {
    pending: 0,
    live: 0,
    liveByClass: { member: 0, store: 0, operator: 0 },
    endingSoon: 0,
    monthPointIncome: 0,
    monthCashIncome: 0,
    monthPointRefund: 0,
    monthCashRefund: 0,
    grid: { community: empty(), trade: empty(), delivery: empty(), common: empty() },
    sampleExcluded: 0,
  };
  for (const r of rows) {
    if (r.status === "deleted") continue;
    if (advertiserClass && r.advertiserClass !== advertiserClass) continue;
    if (r.isSample) {
      out.sampleExcluded += 1;
      continue;
    }
    if (isAdsConsoleAwaitingApproval(r)) out.pending += 1;
    if (r.status === "live") {
      out.live += 1;
      out.liveByClass[r.advertiserClass] += 1;
    }
    if (adsConsoleEndingSoon(r, nowMs)) out.endingSoon += 1;
    if (r.status !== "ended" && r.status !== "rejected") {
      const cell = (out.grid[r.domain][r.group] ??= { active: 0, total: 0 });
      cell.total += 1;
      if (r.status === "live" || r.status === "scheduled") cell.active += 1;
    }

    const startMs = Date.parse(r.startAt ?? r.at ?? "");
    const inMonth = Number.isFinite(startMs) && startMs >= monthStart && startMs <= nowMs;
    if (inMonth && r.payAmount != null && r.currency !== "free") {
      const paid = r.payStatus === "paid" || r.payStatus === "partial_refund";
      if (paid) {
        if (r.currency === "point") out.monthPointIncome += r.payAmount;
        else out.monthCashIncome += r.payAmount;
      }
      if (r.refundAmount != null && (r.payStatus === "partial_refund" || r.payStatus === "refunded")) {
        if (r.currency === "point") out.monthPointRefund += r.refundAmount;
        else out.monthCashRefund += r.refundAmount;
      }
    }
  }
  return out;
}

export function isAdsConsoleCurrency(v: unknown): v is AdsConsoleCurrency {
  return v === "point" || v === "cash" || v === "free";
}

export function isAdsConsoleAdvertiserClass(v: unknown): v is AdsConsoleAdvertiserClass {
  return v === "member" || v === "store" || v === "operator";
}
