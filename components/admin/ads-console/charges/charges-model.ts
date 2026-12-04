/**
 * 광고·배너 › 충전 승인 — 회원 포인트 · 매장 Cash 를 같은 칸의 표 하나로 (광고 설계 v4 6-10 · 7-18).
 * 칸: 신청 시각 · 신청자 · 금액 · 입금 증빙 · 상태 · 승인/반려. 순수 함수 (화면·시험 공용 — 서버 모듈 import 없음).
 * 읽기·처리는 기존 API 그대로: 포인트 `GET/PATCH /api/admin/point-charges` · Cash `GET/POST /api/admin/business-cash-charges`.
 */
import type { PointChargeAdminScope } from "@/lib/points/point-charge-admin-scope";
import type { PointChargeRequest } from "@/lib/types/point";

export type ChargeTab = "point" | "cash";
export const CHARGE_TABS: readonly ChargeTab[] = ["point", "cash"] as const;

/** 상태 거름 — 처리 대기(기본) · 승인 · 반려 · 전체 */
export type ChargeStatusFilter = "open" | "approved" | "rejected" | "all";
export const CHARGE_STATUS_FILTERS: readonly ChargeStatusFilter[] = ["open", "approved", "rejected", "all"] as const;

/**
 * 화면 탭 — 포인트 · Cash · 전체 (재감사 v2 §3: 「충전 승인」 배지 = 포인트 + Cash 처리 대기 합 → 메뉴는 「전체」 탭으로 연다).
 * 「전체」 = 두 목록 API 를 같은 상태 거름으로 각각 읽어 시간순으로 합친다 (표 행은 각자 `ChargeTab`).
 */
export type ChargeViewTab = ChargeTab | "all";
export const CHARGE_VIEW_TABS: readonly ChargeViewTab[] = ["all", "point", "cash"] as const;
/** 「전체」 탭에서 표마다 읽는 최대 줄 (목록 API 쪽 크기 상한 100) — 넘으면 화면이 그 탭으로 가는 안내를 보인다 */
export const CHARGE_ALL_VIEW_PER_SOURCE = 100;

/** 기본(주소에 탭 없음) = 「전체」 — 충전 승인 배지(포인트 + Cash)와 같은 범위 (재감사 v2 §3-6) */
export function parseChargeTab(raw: string | null | undefined): ChargeViewTab {
  return raw === "cash" ? "cash" : raw === "point" ? "point" : "all";
}

/** 「전체」 탭 두 표 합치기 — 신청 시각 최신 순 (같은 시각이면 포인트 먼저) */
export function mergeChargeRowsByTime(point: readonly ChargeRow[], cash: readonly ChargeRow[]): ChargeRow[] {
  return [...point, ...cash].sort((a, b) => {
    const d = Date.parse(b.requestedAt) - Date.parse(a.requestedAt);
    if (Number.isFinite(d) && d !== 0) return d;
    return a.tab === b.tab ? 0 : a.tab === "point" ? -1 : 1;
  });
}

export function parseChargeStatusFilter(raw: string | null | undefined): ChargeStatusFilter {
  const v = String(raw ?? "").trim().toLowerCase();
  return v === "approved" || v === "rejected" || v === "all" ? v : "open";
}

/** 한 행의 상태 (두 표의 상태 값을 하나로) */
export type ChargeState = "open" | "approved" | "rejected" | "cancelled";

/** Cash 신청 행 (`/api/admin/business-cash-charges` 응답) */
export type CashChargeApiRow = {
  id: string;
  store_id: string;
  store_name?: string | null;
  owner_user_id: string;
  amount_minor: number;
  status: string;
  created_at: string;
  decided_at?: string | null;
  reject_reason?: string | null;
  payment_method?: string | null;
  payment_reference?: string | null;
  proof_file_path?: string | null;
  decided_reason?: string | null;
  admin_name?: string | null;
};

export type ChargeRow = {
  id: string;
  tab: ChargeTab;
  requestedAt: string;
  /** 신청자 이름 (회원 닉네임 · 매장 이름) — 없으면 null → 화면이 「이름 없음」 */
  applicantName: string | null;
  applicantHref: string;
  /** 금액: 포인트 = 받을 포인트(P) · Cash = minor */
  amount: number;
  /** 포인트 신청의 입금 금액(₱) — Cash 는 null */
  paidPhp: number | null;
  /** 입금 수단 코드 (포인트 = PointPaymentMethod · Cash = payment_method) */
  method: string | null;
  /** 입금 증빙 글 (입금자 이름 · 참조번호) — 없으면 null */
  evidenceText: string | null;
  /** 입금 증빙 사진 주소 (포인트 신청의 영수증 사진만) */
  evidenceImageUrl: string | null;
  /** Apple 결제 거래번호 (있으면 Apple 결제 확인 화면 링크) */
  appleTxn: string | null;
  state: ChargeState;
  rejectReason: string | null;
  decidedAt: string | null;
  /** 처리 대기 = 승인·반려 버튼을 누를 수 있다 */
  canAct: boolean;
  /** 포인트 신청이 보류(on_hold) 중 — Cash 는 항상 false (보류 단계 없음) */
  onHold: boolean;
};

/** 포인트 신청 상태 → 한 행 상태 (pending·waiting_confirm·on_hold = 처리 대기) */
export function chargeStateOfPoint(status: string): ChargeState {
  if (status === "approved") return "approved";
  if (status === "rejected") return "rejected";
  if (status === "cancelled") return "cancelled";
  return "open";
}

/** Cash 신청 상태(대문자) → 한 행 상태 */
export function chargeStateOfCash(status: string): ChargeState {
  const s = String(status ?? "").toUpperCase();
  if (s === "APPROVED") return "approved";
  if (s === "REJECTED") return "rejected";
  if (s === "CANCELLED") return "cancelled";
  return "open";
}

const nz = (v: string | null | undefined) => {
  const s = String(v ?? "").trim();
  return s ? s : null;
};

export function chargeRowOfPoint(r: PointChargeRequest): ChargeRow {
  const state = chargeStateOfPoint(r.requestStatus);
  const note = nz(r.verificationNote);
  return {
    id: r.id,
    tab: "point",
    requestedAt: r.requestedAt,
    applicantName: nz(r.userNickname),
    applicantHref: `/admin/users/${encodeURIComponent(r.userId)}?tab=points`,
    amount: Number(r.pointAmount) || 0,
    paidPhp: Number.isFinite(Number(r.paymentAmount)) ? Number(r.paymentAmount) : null,
    method: nz(r.paymentMethod),
    evidenceText: nz(r.depositorName),
    evidenceImageUrl: nz(r.receiptImageUrl),
    appleTxn: note?.startsWith("apple:") ? note.slice("apple:".length) : null,
    state,
    rejectReason: state === "rejected" ? nz(r.rejectReason) : null,
    decidedAt: nz(r.processedAt) ?? nz(r.approvedAt),
    canAct: state === "open",
    onHold: r.requestStatus === "on_hold",
  };
}

export function chargeRowOfCash(r: CashChargeApiRow): ChargeRow {
  const state = chargeStateOfCash(r.status);
  const ref = nz(r.payment_reference);
  const isApple = r.payment_method === "apple_iap" && !!ref;
  return {
    id: r.id,
    tab: "cash",
    requestedAt: r.created_at,
    applicantName: nz(r.store_name),
    applicantHref: `/admin/finance?tab=store&store=${encodeURIComponent(r.store_id)}`,
    amount: Math.trunc(Number(r.amount_minor) || 0),
    paidPhp: null,
    method: nz(r.payment_method),
    evidenceText: isApple ? ref!.replace(/^apple:/, "") : ref,
    evidenceImageUrl: null,
    appleTxn: isApple ? ref!.replace(/^apple:/, "") : null,
    state,
    rejectReason: state === "rejected" ? nz(r.reject_reason) ?? nz(r.decided_reason) : null,
    decidedAt: nz(r.decided_at),
    canAct: state === "open",
    onHold: false,
  };
}

/** 목록 조회 주소 — 두 API 의 상태 값 형식이 달라 여기서 한 번에 바꾼다 */
export function chargeListApiUrl(input: {
  tab: ChargeTab;
  /** `on_hold` = 포인트 신청 보류만 (범위판 「보류」 탭 · 포인트 API 의 기존 상태 값) */
  status: ChargeStatusFilter | "on_hold";
  page: number;
  size: number;
  /** 알림·딥링크로 온 신청 한 건 (그 건만 따로 읽어 맨 위에) */
  requestId?: string | null;
  storeId?: string | null;
  /** 정보 공유 범위판 — 포인트 신청 중 정보 공유 시트에서 시작한 충전만 (`scope=community`) */
  pointScope?: PointChargeAdminScope | null;
}): string {
  const offset = String(Math.max(0, (input.page - 1) * input.size));
  if (input.tab === "point") {
    const status = input.status === "open" ? "open" : input.status;
    const qs = new URLSearchParams({ status, limit: String(input.size), offset });
    if (input.pointScope) qs.set("scope", input.pointScope);
    return `/api/admin/point-charges?${qs.toString()}`;
  }
  const status = input.status === "open" ? "PENDING" : input.status === "all" ? "all" : input.status.toUpperCase();
  const qs = new URLSearchParams({ status, limit: String(input.size), offset });
  if (input.storeId) qs.set("store_id", input.storeId);
  return `/api/admin/business-cash-charges?${qs.toString()}`;
}

/** 딥링크 한 건 조회 주소 (상태와 무관) — 포인트는 id 검색(`q`=uuid), Cash 는 `request_id` */
export function chargeFocusApiUrl(tab: ChargeTab, requestId: string, pointScope?: PointChargeAdminScope | null): string {
  if (tab === "point") {
    const qs = new URLSearchParams({ status: "all", q: requestId, limit: "1" });
    if (pointScope) qs.set("scope", pointScope);
    return `/api/admin/point-charges?${qs}`;
  }
  return `/api/admin/business-cash-charges?${new URLSearchParams({ status: "all", request_id: requestId })}`;
}

/** 딥링크 한 건을 맨 위에 (같은 id 는 한 번만) */
export function withFocusRowFirst(rows: ChargeRow[], focus: ChargeRow | null): ChargeRow[] {
  if (!focus) return rows;
  return [focus, ...rows.filter((r) => r.id !== focus.id)];
}
