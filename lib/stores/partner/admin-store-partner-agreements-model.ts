/**
 * 어드민 「입점 계약」 목록 — 순수 규칙 (서버·화면·테스트 공용).
 * 실매장(store_kind='real')만. 필터: 승인 대기 / 승인 / 재동의 필요(현재 게시 버전 미동의) / 전체.
 */
import {
  activeFreeUntilOrNull,
  resolveLaunchFreeUntilForApproval,
  storeHasAgreedToVersion,
  type StorePartnerAgreementRow,
  type StorePartnerAgreementSource,
} from "@/lib/stores/partner/store-partner-agreement-contract";
import { formatReliefEndInclusive } from "@/lib/stores/fee-relief/fee-relief-contract";

export const ADMIN_PARTNER_AGREEMENT_FILTERS = ["pending", "approved", "reconsent", "all"] as const;
export type AdminPartnerAgreementFilter = (typeof ADMIN_PARTNER_AGREEMENT_FILTERS)[number];

export function parseAdminPartnerAgreementFilter(v: string | null | undefined): AdminPartnerAgreementFilter {
  const s = String(v ?? "").trim();
  return (ADMIN_PARTNER_AGREEMENT_FILTERS as readonly string[]).includes(s) ? (s as AdminPartnerAgreementFilter) : "pending";
}

/** 심사 상태 묶음 — 승인 대기 = 신청·심사 중·보완 요청, 승인 = 승인·운영 중지 */
export const PARTNER_PENDING_STATUSES = ["pending", "under_review", "revision_requested"] as const;
export const PARTNER_APPROVED_STATUSES = ["approved", "suspended"] as const;

/**
 * 「무료 적용」 칸 (P12, 2026-12-05) — 승인 매장: 오픈 기념 약속(promise) / 매장 전용(store) / 없음.
 * 승인 전: 승인하면 받을 무료 — 약속 끝 ≥ 서명·수정 무료일이면 promise_on_approval, 아니면 store_on_approval.
 */
export type LaunchFreePolicyState = "promise" | "store" | "promise_on_approval" | "store_on_approval" | "none";

/** 무료 덮개 — 감면 규칙(promise·store) 또는 예전 0% 정책 행(store) */
export type AdminLaunchFreeCoverage = { endsAt: string | null; source: "promise" | "store" };

export type AdminPartnerAgreementStoreInput = {
  id: string;
  storeName: string;
  ownerLabel: string;
  approvalStatus: string;
  categoryName: string;
  topicName: string;
};

export type AdminPartnerAgreementListRow = {
  storeId: string;
  storeName: string;
  ownerLabel: string;
  approvalStatus: string;
  categoryName: string;
  topicName: string;
  latestVersion: string | null;
  latestAgreedAt: string | null;
  latestSource: StorePartnerAgreementSource | null;
  /** 서명 당시 무료 종료일 (최신 동의) */
  agreedFreeUntil: string | null;
  feePercentAfter: number | null;
  agreementCount: number;
  /** 어드민이 바꾼 무료 종료일 */
  overrideFreeUntil: string | null;
  /** 현재 게시 버전에 동의했는지 (게시본 없으면 true) */
  agreedCurrentVersion: boolean;
  launchPolicyState: LaunchFreePolicyState;
  launchPolicyEndsAt: string | null;
  /** 칸에 보여 줄 마지막 무료 날짜 (필리핀 날짜) — none 이면 null */
  launchFreeDay: string | null;
};

export function isApprovedLikeStatus(status: string): boolean {
  return (PARTNER_APPROVED_STATUSES as readonly string[]).includes(status);
}

export function isPendingLikeStatus(status: string): boolean {
  return (PARTNER_PENDING_STATUSES as readonly string[]).includes(status);
}

/** 감면 규칙 끝(배타, 다음날 00:00 PHT) → 마지막 무료 날짜. 끝 없음(예전 정책 행 · 계속) = null */
function coverageLastDay(endsAt: string | null): string | null {
  if (!endsAt) return null;
  const d = formatReliefEndInclusive(endsAt).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
}

/** 「무료 적용」 칸 상태 + 표시 날짜 (P12) */
export function resolveLaunchPolicyState(input: {
  approvalStatus: string;
  coverage: AdminLaunchFreeCoverage | null;
  overrideFreeUntil: string | null;
  agreedFreeUntil: string | null;
  now?: Date;
}): { state: LaunchFreePolicyState; day: string | null } {
  const cov = input.coverage;
  if (isApprovedLikeStatus(input.approvalStatus)) {
    if (!cov) return { state: "none", day: null };
    return { state: cov.source, day: coverageLastDay(cov.endsAt) };
  }
  const fu = activeFreeUntilOrNull(
    resolveLaunchFreeUntilForApproval({
      overrideFreeUntil: input.overrideFreeUntil,
      latestAgreementFreeUntil: input.agreedFreeUntil,
    }),
    input.now
  );
  if (cov?.source === "promise") {
    const promiseDay = coverageLastDay(cov.endsAt);
    if (!fu || (promiseDay != null && promiseDay >= fu)) return { state: "promise_on_approval", day: promiseDay };
  }
  if (fu) return { state: "store_on_approval", day: fu };
  return { state: "none", day: null };
}

export function buildAdminPartnerAgreementRow(input: {
  store: AdminPartnerAgreementStoreInput;
  agreements: readonly StorePartnerAgreementRow[];
  overrideFreeUntil: string | null;
  /** 무료 덮개 — 승인 전 매장도 「승인하면 받을 무료」로 넘긴다 (승인 여부는 여기서 구분) */
  launchPolicy: AdminLaunchFreeCoverage | null;
  currentVersion: string | null;
  now?: Date;
}): AdminPartnerAgreementListRow {
  const sorted = [...input.agreements].sort((a, b) => (a.agreedAt < b.agreedAt ? 1 : a.agreedAt > b.agreedAt ? -1 : 0));
  const latest = sorted[0] ?? null;
  const launchState = resolveLaunchPolicyState({
    approvalStatus: input.store.approvalStatus,
    coverage: input.launchPolicy,
    overrideFreeUntil: input.overrideFreeUntil,
    agreedFreeUntil: latest?.freeUntil ?? null,
    now: input.now,
  });
  return {
    storeId: input.store.id,
    storeName: input.store.storeName,
    ownerLabel: input.store.ownerLabel,
    approvalStatus: input.store.approvalStatus,
    categoryName: input.store.categoryName,
    topicName: input.store.topicName,
    latestVersion: latest?.documentVersion ?? null,
    latestAgreedAt: latest?.agreedAt ?? null,
    latestSource: latest?.source ?? null,
    agreedFreeUntil: latest?.freeUntil ?? null,
    feePercentAfter: latest?.feePercentAfter ?? null,
    agreementCount: sorted.length,
    overrideFreeUntil: input.overrideFreeUntil,
    agreedCurrentVersion: storeHasAgreedToVersion(sorted, input.currentVersion),
    launchPolicyState: launchState.state,
    launchPolicyEndsAt: input.launchPolicy?.endsAt ?? null,
    launchFreeDay: launchState.day,
  };
}

export function adminPartnerAgreementRowMatches(
  row: AdminPartnerAgreementListRow,
  filter: AdminPartnerAgreementFilter
): boolean {
  switch (filter) {
    case "all":
      return true;
    case "pending":
      return isPendingLikeStatus(row.approvalStatus);
    case "approved":
      return isApprovedLikeStatus(row.approvalStatus);
    case "reconsent":
      return isApprovedLikeStatus(row.approvalStatus) && !row.agreedCurrentVersion;
  }
}
