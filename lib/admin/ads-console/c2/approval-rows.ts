/**
 * 광고 어드민 C2 — 승인 대기 목록 행 (설계 plan.html v3 §4 「승인 대기」 · §5-1 「승인 대기」 줄 · impl-spec §2·§3).
 * 원천 = 광고 상세·전체 광고와 같은 목록 행(`AdsConsoleRow` — 원장 함수 값 + 검토 요청된 운영 팝업/당겨서 새로고침 표시).
 * 무엇이 승인 대기인지 = `isAdsConsoleAwaitingApproval` 하나 (광고 현황 숫자와 같은 판정).
 * 버튼·흐린 이유 = 판정 표(`action-matrix.ts`) 그대로 · 돈 = `money-preview.ts` 그대로 (상세와 같은 함수).
 */
import type { AdsConsoleRowWithSource } from "@/lib/admin/ads-console/list-model";
import type { AdsConsoleButton, AdsConsoleKind } from "@/lib/admin/ads-console/types";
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
