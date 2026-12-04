"use client";

import { createAccountShapeMemory } from "@/lib/home/account-shape-memory";
import type { OwnerStoreGateState } from "@/lib/stores/store-admin-access";

/**
 * 배달 모집 배너 주 버튼·고객센터 FAB 유형용 매장 상태 기억 — 계정별 (`createAccountShapeMemory`).
 * 예전에는 `GET /api/me/stores` 응답 전까지 주 버튼 자리가 비어 있고 FAB 가 회원용 「고객센터」(초록)였다가
 * 응답 뒤 「매장 진입 · 쿠폰 받기」 버튼이 나타나고 FAB 가 「매장 고객센터」(갈색)로 바뀌었다
 * (실기 2026-12-05 05:51 PHT Samsung · 운영 2e93f12 · 누르고 약 0.5초 뒤).
 * 이 기기에서 이 계정이 마지막으로 받은 매장 상태를 첫 그림부터 쓰고, 응답이 오면 응답 값으로 고친다.
 *
 * 값: 판정 종류 + (대기 계열) 승인 상태 코드 + 첫 매장 id. 반려 사유·수정 요청 글은 넣지 않는다(화면 버튼에 안 쓰임).
 * 로그아웃·계정 전환 정리 때 손님 칸만 남는다(`ACCOUNT_SHAPE_MEMORY_STORAGE_KEYS`) — 손님은 매장 없음.
 * 남는 위험: 매장 상태가 바뀐 뒤(다른 기기, 또는 이 기기의 내정보·사장님 화면에서 신청·승인 변경) 다음 DIPICK 진입 1회는
 * 예전 버튼·FAB 로 그렸다가 응답 뒤 바뀐다 — 기억을 고치는 곳은 DIPICK 응답 하나뿐.
 */
export const DELIVERY_STORE_OWNER_ENTRY_STORAGE_KEY = "dibay:delivery-owner-entry:v1";

export type DeliveryStoreOwnerEntryShape = {
  kind: OwnerStoreGateState["kind"];
  /** pending 만 — DB `approval_status` 코드 */
  approvalStatus: string | null;
  storeId: string | null;
};

const CODE_RE = /^[a-z_]{1,40}$/;
const ID_RE = /^[0-9a-zA-Z-]{1,64}$/;

export function parseDeliveryStoreOwnerEntryShape(v: unknown): DeliveryStoreOwnerEntryShape | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const kind = o.kind === "empty" || o.kind === "approved" || o.kind === "pending" ? o.kind : null;
  if (!kind) return null;
  const approvalStatus =
    kind === "pending" && typeof o.approvalStatus === "string" && CODE_RE.test(o.approvalStatus) ? o.approvalStatus : null;
  const storeId = kind !== "empty" && typeof o.storeId === "string" && ID_RE.test(o.storeId) ? o.storeId : null;
  return { kind, approvalStatus, storeId };
}

export const deliveryStoreOwnerEntryMemory = createAccountShapeMemory<DeliveryStoreOwnerEntryShape>(
  DELIVERY_STORE_OWNER_ENTRY_STORAGE_KEY,
  parseDeliveryStoreOwnerEntryShape
);

/** 기억 값 → 판정 상태 (반려 사유·수정 요청은 버튼에 쓰지 않으므로 비움) */
export function gateFromDeliveryStoreOwnerEntryShape(shape: DeliveryStoreOwnerEntryShape): OwnerStoreGateState {
  if (shape.kind === "pending") {
    return { kind: "pending", approval_status: shape.approvalStatus ?? "", rejected_reason: null, revision_note: null };
  }
  return { kind: shape.kind };
}

export function deliveryStoreOwnerEntryShapeFrom(gate: OwnerStoreGateState, storeId: string | null): DeliveryStoreOwnerEntryShape {
  return {
    kind: gate.kind,
    approvalStatus: gate.kind === "pending" && CODE_RE.test(gate.approval_status) ? gate.approval_status : null,
    storeId: gate.kind === "empty" ? null : storeId && ID_RE.test(storeId) ? storeId : null,
  };
}
