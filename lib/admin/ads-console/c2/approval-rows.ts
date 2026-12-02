/**
 * 광고 어드민 C2 — 승인 대기 목록 행 (설계 plan.html v3 §4 「승인 대기」 · §5-1 「승인 대기」 줄 · impl-spec §2·§3).
 * 원천 = 광고 상세·전체 광고와 같은 목록 행(`AdsConsoleRow` — 원장 함수 값 + 검토 요청된 운영 팝업/당겨서 새로고침 표시).
 * 무엇이 승인 대기인지 = `isAdsConsoleAwaitingApproval` 하나 (광고 현황 숫자와 같은 판정).
 * 버튼·흐린 이유 = 판정 표(`action-matrix.ts`) 그대로 · 돈 = `money-preview.ts` 그대로 (상세와 같은 함수).
 */
import type { AdsConsoleRowWithSource } from "@/lib/admin/ads-console/list-model";
import {
  isAdsConsoleKind,
  isAdsConsoleKindGroup,
  type AdsConsoleAdvertiserClass,
  type AdsConsoleButton,
  type AdsConsoleDomain,
  type AdsConsoleKind,
  type AdsConsoleKindGroup,
} from "@/lib/admin/ads-console/types";
import { isAdsConsoleAdvertiserClass } from "@/lib/admin/ads-console/list-model";
import { isAdsConsoleAwaitingApproval, resolveAdsConsoleButtons } from "@/lib/admin/ads-console/action-matrix";
import { adsConsoleCopyHref, adsConsoleDetailHref, adsConsoleEditHref } from "@/lib/admin/ads-console/kinds";
import { approvalMoneyPreview, type ApprovalMoneyPreview } from "@/lib/admin/ads-console/money-preview";

/** 동시 처리 보호 판 — 배달 광고(DIPICK 배너·매장 홍보)는 공통 조치 API 가 필수로 요구한다 */
export type ApprovalVersion = { lifecycle: string; updatedAt: string };

export type ApprovalAction = "approve" | "reject" | "request_changes";
const APPROVAL_ACTIONS: readonly ApprovalAction[] = ["approve", "reject", "request_changes"];

export type ApprovalRow = AdsConsoleRowWithSource & {
  version: ApprovalVersion | null;
  money: ApprovalMoneyPreview;
  /** 판정 표의 승인·반려·수정 요청 버튼 (켜짐/흐림 + 이유) */
  buttons: AdsConsoleButton[];
  detailHref: string;
};

/** 승인 대기 행의 판정 표 버튼 (상세 화면과 같은 입력) */
export function approvalButtonsOf(row: AdsConsoleRowWithSource): AdsConsoleButton[] {
  const editHref = adsConsoleEditHref({
    kind: row.kind,
    id: row.id,
    family: row.family,
    linkedRequestId: row.linkedRequestId,
    linkedCampaignId: row.linkedCampaignId,
    advertiserId: row.advertiserId,
  });
  return resolveAdsConsoleButtons({
    kind: row.kind,
    status: row.status,
    advertiserClass: row.advertiserClass,
    payStatus: row.payStatus,
    deleteKind: row.deleteKind,
    pausedBy: row.pausedBy,
    editHref,
    copyHref: adsConsoleCopyHref(row.kind, row.id, row.domain),
    family: row.family,
  }).filter((b) => (APPROVAL_ACTIONS as readonly string[]).includes(b.action));
}

/** 배달 광고 판 열쇠 (`kind:id`) */
export const approvalVersionKey = (kind: AdsConsoleKind, id: string) => `${kind}:${id}`;

export function toApprovalRows(
  rows: readonly AdsConsoleRowWithSource[],
  versions: ReadonlyMap<string, ApprovalVersion> = new Map()
): ApprovalRow[] {
  const out: ApprovalRow[] = [];
  for (const r of rows) {
    if (!isAdsConsoleAwaitingApproval(r)) continue;
    out.push({
      ...r,
      version: versions.get(approvalVersionKey(r.kind, r.id)) ?? null,
      money: approvalMoneyPreview({ currency: r.currency, payAmount: r.payAmount, payStatus: r.payStatus }),
      buttons: approvalButtonsOf(r),
      detailHref: adsConsoleDetailHref(r.kind, r.id),
    });
  }
  // 오래 기다린 것부터 (신청 시각 오름차순)
  return out.sort((a, b) => String(a.at ?? "").localeCompare(String(b.at ?? "")));
}

/** 조치 API 몸통 (impl-spec §3 `POST /api/admin/ads-console/action` {kind,id,action,payload}) — 판이 있으면 함께 보낸다 */
export function approvalActionBody(
  row: Pick<ApprovalRow, "kind" | "id"> & { version?: ApprovalVersion | null },
  action: ApprovalAction,
  reason: string
) {
  const r = reason.trim();
  const version = row.version
    ? { expectedLifecycle: row.version.lifecycle, expectedUpdatedAt: row.version.updatedAt }
    : {};
  return {
    kind: row.kind,
    id: row.id,
    action,
    payload: action === "approve" ? { ...(r ? { reason: r } : {}), ...version } : { reason: r, message: r, ...version },
  };
}

/** 반려·수정 요청은 사유 필수 (설계 5-1) */
export function approvalReasonRequired(action: ApprovalAction): boolean {
  return action !== "approve";
}

/** 승인 대기 화면 주소 — 광고 현황에서 고른 광고주 구분을 `?class=` 로 넘긴다 */
export const ADS_CONSOLE_APPROVALS_PATH = "/admin/advertising/approvals";
export function adsConsoleApprovalsHref(advertiserClass: AdsConsoleAdvertiserClass | null | undefined): string {
  return advertiserClass ? `${ADS_CONSOLE_APPROVALS_PATH}?class=${advertiserClass}` : ADS_CONSOLE_APPROVALS_PATH;
}

export type ApprovalFilter = {
  group: AdsConsoleKindGroup | null;
  domain: AdsConsoleDomain | null;
  /** 여러 종류 = 쉼표로 (`?kind=delivery_banner,delivery_sponsored` — 처리 대기 「배달 광고 운영」 줄) */
  kind: readonly AdsConsoleKind[] | null;
  advertiserClass: AdsConsoleAdvertiserClass | null;
};

/** 주소 → 승인 대기 거름 (`?group=` · `?kind=`(옛 주소·처리 대기, 쉼표로 여러 개) · `?class=` 회원 광고/매장 광고/운영 광고). 도메인은 화면이 따로 읽는다. */
export function parseApprovalFilterParams(get: (key: string) => string | null): Omit<ApprovalFilter, "domain"> {
  const group = get("group");
  const kinds = String(get("kind") ?? "")
    .split(",")
    .map((k) => k.trim())
    .filter(isAdsConsoleKind);
  const cls = get("class");
  return {
    group: isAdsConsoleKindGroup(group) ? group : null,
    kind: kinds.length > 0 ? kinds : null,
    advertiserClass: isAdsConsoleAdvertiserClass(cls) ? cls : null,
  };
}

export function filterApprovalRows<T extends Pick<ApprovalRow, "group" | "domain" | "kind" | "advertiserClass">>(
  rows: readonly T[],
  f: ApprovalFilter
): T[] {
  return rows.filter(
    (r) =>
      (!f.group || r.group === f.group) &&
      (!f.domain || r.domain === f.domain) &&
      (!f.kind || f.kind.includes(r.kind)) &&
      (!f.advertiserClass || r.advertiserClass === f.advertiserClass)
  );
}
