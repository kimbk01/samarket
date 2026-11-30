/**
 * 광고 어드민 C2 — 승인 대기 목록 행 (설계 plan.html v3 §4 「승인 대기」 · impl-spec §2·§3).
 * 원천 = 기존 원장 읽기(`/api/admin/ads-control-plane?status=pending`) 의 행. 새 조회·새 판정 없음.
 * 승인이 필요한 종류만 남긴다: 피드 배너 회원 신청 · DIPICK 배너·매장 홍보 · 매장 팝업 · 검토 요청된 팝업/당겨서 새로고침.
 */
import type { AdsActionItem, AdsLedgerKind } from "@/lib/admin/ads-control-plane/types";
import { approvalMoneyPreview, type ApprovalMoneyPreview } from "@/lib/admin/ads-console/c2/ad-money";

export const APPROVAL_KINDS: readonly AdsLedgerKind[] = [
  "feed_member",
  "delivery_banner",
  "delivery_sponsored",
  "popup_owner",
  "popup_admin",
  "ptr",
] as const;

export type ApprovalAdvertiserClass = "member" | "store" | "operator";

export type ApprovalRow = {
  kind: AdsLedgerKind;
  /** 원장 source_id (광고 상세 주소 id) */
  id: string;
  title: string | null;
  advertiserClass: ApprovalAdvertiserClass;
  advertiserName: string | null;
  ledgerDomain: string;
  locationKey: string | null;
  locationTargetName: string | null;
  startAt: string | null;
  endAt: string | null;
  requestedAt: string | null;
  money: ApprovalMoneyPreview;
  detailHref: string;
};

/** 원장 item_id (`feed:<uuid>`·`delivery:<uuid>` …) → source_id */
export function sourceIdFromItemId(itemId: string): string {
  const s = String(itemId ?? "").trim();
  const i = s.lastIndexOf(":");
  return i >= 0 ? s.slice(i + 1) : s;
}

export function adsConsoleDetailHref(kind: string, id: string): string {
  return `/admin/advertising/ads/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`;
}

function advertiserClassOf(t: string): ApprovalAdvertiserClass {
  if (t === "member") return "member";
  if (t === "store") return "store";
  return "operator";
}

export function toApprovalRows(items: readonly AdsActionItem[]): ApprovalRow[] {
  const out: ApprovalRow[] = [];
  for (const it of items) {
    const l = it.ledger;
    if (!l || l.deleted || l.statusTab !== "pending") continue;
    if (!(APPROVAL_KINDS as readonly string[]).includes(l.kind)) continue;
    const id = sourceIdFromItemId(it.id);
    if (!id) continue;
    out.push({
      kind: l.kind,
      id,
      title: String(it.title ?? "").trim() || null,
      advertiserClass: advertiserClassOf(l.advertiserType),
      advertiserName: l.advertiserName,
      ledgerDomain: l.ledgerDomain,
      locationKey: l.locationKey,
      locationTargetName: l.locationTargetName ?? l.locationTarget,
      startAt: l.startAt,
      endAt: l.endAt,
      requestedAt: it.at || null,
      money: approvalMoneyPreview({ payCurrency: l.payCurrency, payAmount: l.payAmount, payStatus: l.payStatus }),
      detailHref: adsConsoleDetailHref(l.kind, id),
    });
  }
  // 오래 기다린 것부터 (신청 시각 오름차순)
  return out.sort((a, b) => String(a.requestedAt ?? "").localeCompare(String(b.requestedAt ?? "")));
}

/** 조치 API 몸통 (impl-spec §3 `POST /api/admin/ads-console/action` {kind,id,action,payload}) */
export type ApprovalAction = "approve" | "reject" | "request_changes";

export function approvalActionBody(row: Pick<ApprovalRow, "kind" | "id">, action: ApprovalAction, reason: string) {
  const r = reason.trim();
  return {
    kind: row.kind,
    id: row.id,
    action,
    payload: action === "approve" ? (r ? { reason: r } : {}) : { reason: r, message: r },
  };
}

/** 반려·수정 요청은 사유 필수 (설계 5-1) */
export function approvalReasonRequired(action: ApprovalAction): boolean {
  return action !== "approve";
}
