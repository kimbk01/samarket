"use client";

/**
 * 어드민 감사 7단계 S5 — 관리자 공용 결과 안내(토스트) 단 하나.
 * - 호스트는 관리자 셸(`AdminPlatformShell`)에 1곳만 둔다. 화면은 `useAdminToast()` 로만 띄운다
 *   (화면 자체 `notice`·`msg`·`banner` state 는 전수 래칫 `localNoticeState` 가 센다).
 * - 위치 왼쪽 아래 · 성공·안내는 3초(`ADMIN_TOAST_DURATION_MS` = 공통 토스트 시간) 뒤 사라지고, 오류는 닫을 때까지 남는다.
 * - 한 번에 최대 3개(오래된 것부터 밀려남) · 성공 = `role=status`(polite) · 오류 = `role=alert`(assertive).
 * 상태 저장 방식은 사장님 앱 공용 토스트(`OwnerToastHost`)와 같다 — 관리자 셸은 위치·오류 유지 규칙이 달라 따로 둔다.
 * - 선택 링크 칸(`action: { label, href }`, 마무리 R1): 새 건 알림처럼 「열기」 링크가 필요한 안내. 링크는 미리읽기를 끄고
 *   (모든 관리자 화면에 뜬다), 누르면 토스트가 닫힌다. 링크 달린 안내는 누를 시간을 두려고 8초(`ADMIN_TOAST_ACTION_DURATION_MS`) 남는다.
 */

import Link from "next/link";
import { useEffect, useSyncExternalStore } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { DIBAY_TOAST_Z_CLASS } from "@/lib/main-menu/bottom-nav-config";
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

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getSnapshot = () => items;
const getServerSnapshot = () => EMPTY;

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

function dismissAdminToast(id: number) {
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

const TONE_CLASS: Record<AdminToastKind, string> = {
  success: "border-l-sam-success",
  info: "border-l-sam-primary",
  error: "border-l-sam-danger",
};

function AdminToastRow({ item, dismissLabel }: { item: AdminToastItem; dismissLabel: string }) {
  const hasAction = Boolean(item.action);
  useEffect(() => {
    if (item.kind === "error") return;
    const timer = setTimeout(
      () => dismissAdminToast(item.id),
      hasAction ? ADMIN_TOAST_ACTION_DURATION_MS : ADMIN_TOAST_DURATION_MS
    );
    return () => clearTimeout(timer);
  }, [item.id, item.kind, hasAction]);

  return (
    <div
      role={item.kind === "error" ? "alert" : "status"}
      aria-live={item.kind === "error" ? "assertive" : "polite"}
      data-admin-toast={item.kind}
      data-admin-toast-source={item.source}
      className={`pointer-events-auto flex w-full items-start gap-2 rounded-ui-rect border border-l-4 border-sam-border bg-sam-surface px-3 py-2.5 text-[14px] leading-5 text-sam-fg shadow-sam-elevated ${TONE_CLASS[item.kind]}`}
    >
      <span className="min-w-0 flex-1">
        <span className="block whitespace-pre-wrap break-words">{item.message}</span>
        {item.action ? (
          <Link
            href={item.action.href}
            /** 토스트는 모든 관리자 화면에 뜬다 — 미리읽기 끔(헤더 아이콘·셸 링크와 같게) */
            prefetch={false}
            onClick={() => dismissAdminToast(item.id)}
            data-admin-toast-action="1"
            className="mt-1 inline-block text-[13px] font-semibold text-sam-primary underline"
          >
            {item.action.label}
          </Link>
        ) : null}
      </span>
      <button
        type="button"
        aria-label={dismissLabel}
        data-admin-toast-dismiss="1"
        onClick={() => dismissAdminToast(item.id)}
        className="-my-1 -mr-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sam-muted hover:bg-sam-surface-muted hover:text-sam-fg"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.25} width="16" height="16" aria-hidden>
          <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
        </svg>
      </button>
    </div>
  );
}

export function AdminToastHost() {
  const { t } = useI18n();
  const list = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  if (list.length === 0) return null;
  return (
    <section
      data-admin-toast-host="1"
      aria-label={t("admin_toast_region")}
      className={`pointer-events-none fixed bottom-[calc(var(--safe-bottom,0px)+1rem)] left-4 flex w-[min(calc(100vw-2rem),384px)] flex-col gap-2 ${DIBAY_TOAST_Z_CLASS}`}
    >
      {list.map((item) => (
        <AdminToastRow key={item.id} item={item} dismissLabel={t("admin_close")} />
      ))}
    </section>
  );
}
