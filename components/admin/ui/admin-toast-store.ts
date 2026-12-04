/**
 * 관리자 공용 토스트 상태·`useAdminToast()` (호스트 없는 순수 상태 — 재감사 v2 §6-11 S5).
 * 화면 부품은 이 파일만 import 해도 된다: 호스트(`AdminToastHost`, 문구 키 사용)를 끌어오지 않아
 * 회원 묶음에 실리는 화면(예: 개발 확인 화면이 쓰는 이벤트 편집기)에도 어드민 문구 키가 따라가지 않는다.
 * 호스트·규칙 설명은 `AdminToastHost.tsx`.
 */
import { DIBAY_TOAST_MS } from "@/lib/ui/dibay-overlay-contract";

export type AdminToastKind = "success" | "info" | "error";
export type AdminToastAction = { label: string; href: string };
export type AdminToastOptions = {
  /** 선택 링크 칸 — 누르면 그 주소로 가고 토스트가 닫힌다 */
  action?: AdminToastAction;
  /** 시험·관측용 출처 표시 (`data-admin-toast-source`) */
  source?: string;
};
export type AdminToastItem = {
  id: number;
  kind: AdminToastKind;
  message: string;
  action?: AdminToastAction;
  source?: string;
};

export const ADMIN_TOAST_MAX_VISIBLE = 3;
export const ADMIN_TOAST_DURATION_MS = DIBAY_TOAST_MS;
/** 링크 달린 안내(성공·안내)는 누를 시간을 둔다 — 예전 새 건 알림 토스트와 같은 8초 */
export const ADMIN_TOAST_ACTION_DURATION_MS = 8000;

const EMPTY: AdminToastItem[] = [];
let items: AdminToastItem[] = EMPTY;
let seq = 0;
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

export function subscribeAdminToasts(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const getAdminToastsSnapshot = () => items;
export const getAdminToastsServerSnapshot = () => EMPTY;

function pushAdminToast(kind: AdminToastKind, message: string, options?: AdminToastOptions) {
  const text = message.trim();
  if (!text) return;
  seq += 1;
  const label = options?.action?.label.trim() ?? "";
  const href = options?.action?.href.trim() ?? "";
  const item: AdminToastItem = {
    id: seq,
    kind,
    message: text,
    ...(label && href ? { action: { label, href } } : {}),
    ...(options?.source ? { source: options.source } : {}),
  };
  items = [...items, item].slice(-ADMIN_TOAST_MAX_VISIBLE);
  emit();
}

export function dismissAdminToast(id: number) {
  const next = items.filter((x) => x.id !== id);
  if (next.length === items.length) return;
  items = next.length === 0 ? EMPTY : next;
  emit();
}

/** 테스트 전용 — 모듈 상태 초기화 */
export function resetAdminToastsForTest() {
  items = EMPTY;
  seq = 0;
  emit();
}

export type AdminToastApi = {
  success: (message: string, options?: AdminToastOptions) => void;
  info: (message: string, options?: AdminToastOptions) => void;
  error: (message: string, options?: AdminToastOptions) => void;
};

const ADMIN_TOAST_API: AdminToastApi = {
  success: (message, options) => pushAdminToast("success", message, options),
  info: (message, options) => pushAdminToast("info", message, options),
  error: (message, options) => pushAdminToast("error", message, options),
};

export function useAdminToast(): AdminToastApi {
  return ADMIN_TOAST_API;
}
