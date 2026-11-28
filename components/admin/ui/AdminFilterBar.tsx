"use client";

/**
 * Admin 목록 필터 바 (설계 v4 §7 「필터 바」).
 * 순서: 기간(from/to) → 상태 → 도메인 특수(children) → 검색어 → 「조회」(primary) / 「초기화」(ghost).
 * 상태는 바꾸는 즉시 적용, 검색어·기간은 「조회」/Enter 로 적용 — 이 규칙은 `useAdminListQuery` 가 지킨다.
 * 상태를 갖지 않는다. 연결 예:
 *   const lq = useAdminListQuery({ statuses: ["pending", "completed"] });
 *   <AdminFilterBar ko={ko} draft={lq.draft} onDraftChange={lq.setDraft} onSubmit={lq.submit} onReset={lq.reset}
 *     status={{ value: lq.query.status, onChange: lq.setStatus, options: [...] }} />
 * 입력 글자 크기 16px (태블릿 확대 방지), 높이 40.
 *
 * 폭 < 600(C, 설계 2026-11-28 §4-4): 검색칸 + 「조회」는 위에 항상, 기간·상태·도메인 필터는 「필터 n」 버튼 → 아래에서
 * 올라오는 시트. 적용된 기간·상태는 칩 한 줄. 시트는 같은 form 안(고정 위치)이라 도메인 입력도 그대로 같은 form 으로 제출된다.
 * 600 이상은 지금 한 줄(넘치면 줄바꿈) 그대로.
 */

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useAdminWindowClass } from "@/lib/admin/layout/admin-window-class";
import { useOverlayHardwareBack } from "@/lib/ui/overlay-back-stack";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import type { AdminListQueryDraft } from "@/lib/admin/list-query/use-admin-list-query";
import { translate, type MessageKey } from "@/lib/i18n/messages";

/** 언어 SSOT B4 — 불리언 언어 값으로 카탈로그 문구를 고른다(원래 `ko ? "…" : "…"` 와 같은 결과). */
function tx(ko: unknown, key: MessageKey, vars?: Record<string, string | number>): string {
  return translate(ko ? "ko" : "en", key, vars);
}

export type AdminFilterStatusOption = { value: string; label: string };

const FIELD =
  "h-10 rounded-ui-rect border border-[var(--admin-console-border)] bg-[var(--admin-console-surface)] px-2.5 text-[16px] text-[var(--admin-console-fg)] focus:outline focus:outline-2 focus:-outline-offset-1 focus:outline-[var(--admin-console-accent)] disabled:opacity-50";
const LABEL = "flex flex-col gap-1 text-[12px] font-medium text-[var(--admin-console-muted)]";

export function AdminFilterBar({
  ko,
  draft,
  onDraftChange,
  onSubmit,
  onReset,
  status,
  showPeriod = true,
  showSearch = true,
  searchPlaceholder,
  pending = false,
  requireCompletePeriod = false,
  children,
  className = "",
}: {
  ko: boolean;
  draft: AdminListQueryDraft;
  onDraftChange: (patch: Partial<AdminListQueryDraft>) => void;
  /** 「조회」/Enter */
  onSubmit: () => void;
  /** 「초기화」 */
  onReset: () => void;
  /** 상태 선택 — 생략하면 숨김. 「전체」(value "") 가 없으면 맨 앞에 자동으로 넣는다. */
  status?: {
    value: string;
    options: readonly AdminFilterStatusOption[];
    onChange: (value: string) => void;
    label?: string;
  };
  showPeriod?: boolean;
  showSearch?: boolean;
  searchPlaceholder?: string;
  /** 조회 중 — 버튼 비활성 */
  pending?: boolean;
  /**
   * 돈 화면(재감사 D-12·D-16): 시작일·종료일 중 하나만 있거나 시작 > 종료면 조회하지 않고 안내.
   * 서버도 같은 입력을 400 `invalid_period` 로 거절한다(`storeCommissionPeriodInputError`). 다른 화면은 지금 동작 그대로.
   */
  requireCompletePeriod?: boolean;
  /** 도메인 특수 필터 (상태와 검색어 사이) */
  children?: ReactNode;
  className?: string;
}) {
  const windowClass = useAdminWindowClass();
  const [sheetOpen, setSheetOpen] = useState(false);
  const sheetPanelRef = useRef<HTMLDivElement | null>(null);
  /** 시트가 열리면 시트로 포커스 — Esc·화면 읽기 순서가 시트 안에서 시작 */
  useEffect(() => {
    if (windowClass === "C" && sheetOpen) sheetPanelRef.current?.focus();
  }, [windowClass, sheetOpen]);
  /** 600 이상으로 넓어지면 시트 닫음 — 다시 좁혀도 저절로 열리지 않게 */
  useEffect(() => {
    if (windowClass !== "C") setSheetOpen(false);
  }, [windowClass]);
  /** Android ◁ = 시트 닫기 */
  useOverlayHardwareBack(windowClass === "C" && sheetOpen, () => setSheetOpen(false));
  const periodIncomplete =
    requireCompletePeriod && showPeriod && (Boolean(draft.from) !== Boolean(draft.to) || (Boolean(draft.from) && draft.from > draft.to));
  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!pending && !periodIncomplete) {
      onSubmit();
      setSheetOpen(false);
    }
  };
  const statusOptions = status
    ? status.options.some((o) => o.value === "")
      ? status.options
      : [{ value: "", label: tx(ko, "common_all") }, ...status.options]
    : [];

  const compact = windowClass === "C";
  const hasSheetFilters = showPeriod || Boolean(status) || Boolean(children);
  const statusLabel = status ? statusOptions.find((o) => o.value === status.value && o.value !== "")?.label : undefined;
  const periodLabel = showPeriod && (draft.from || draft.to) ? `${draft.from || "…"} ~ ${draft.to || "…"}` : undefined;
  const activeChips = [periodLabel, statusLabel].filter((v): v is string => Boolean(v));

  const periodNode = showPeriod ? (
        <div
          className={compact ? "grid grid-cols-2 gap-2" : "flex items-end gap-1"}
          data-admin-filter-period="1"
        >
          <label className={LABEL}>
            {tx(ko, "admin_ui_from")}
            <input
              type="date"
              value={draft.from}
              max={draft.to || undefined}
              onChange={(e) => onDraftChange({ from: e.target.value })}
              className={FIELD}
              name="from"
            />
          </label>
          {compact ? null : (
            <span aria-hidden className="pb-2.5 text-[var(--admin-console-muted)]">
              ~
            </span>
          )}
          <label className={LABEL}>
            {tx(ko, "admin_ui_to")}
            <input
              type="date"
              value={draft.to}
              min={draft.from || undefined}
              onChange={(e) => onDraftChange({ to: e.target.value })}
              className={FIELD}
              name="to"
            />
          </label>
        </div>
      ) : null;

  const periodIncompleteNode = periodIncomplete ? (
        <p role="status" className="basis-full text-[12px] text-sam-danger" data-admin-filter-period-incomplete="1">
          {tx(ko, "admin_ui_pick_both_start_and_end_dates")}
        </p>
      ) : null;

  const statusNode = status ? (
        <label className={LABEL} data-admin-filter-status="1">
          {status.label ?? tx(ko, "admin_ui_status")}
          <select value={status.value} onChange={(e) => status.onChange(e.target.value)} className={FIELD} name="status">
            {statusOptions.map((o) => (
              <option key={o.value || "__all"} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      ) : null;

  const childrenNode = children ? (
        <div className="flex flex-wrap items-end gap-2" data-admin-filter-domain="1">
          {children}
        </div>
      ) : null;

  const searchNode = showSearch ? (
        <label className={`${LABEL} ${compact ? "min-w-0" : "min-w-[12rem]"} flex-1`}>
          {tx(ko, "admin_ui_search")}
          <input
            type="search"
            value={draft.q}
            onChange={(e) => onDraftChange({ q: e.target.value })}
            placeholder={searchPlaceholder ?? tx(ko, "admin_ui_type_and_press_enter")}
            className={FIELD}
            name="q"
            enterKeyHint="search"
          />
        </label>
      ) : null;

  const resetButton = (
        <AdminActionButton type="button" variant="ghost" className="h-10" disabled={pending} onClick={onReset} data-admin-filter-reset="1">
          {tx(ko, "admin_ui_reset")}
        </AdminActionButton>
  );

  const submitButton = (
    <AdminActionButton
      type="submit"
      variant="primary"
      className={compact ? "h-10 shrink-0" : "h-10"}
      disabled={pending || periodIncomplete}
      data-admin-filter-submit="1"
    >
      {tx(ko, "admin_ui_search_btn")}
    </AdminActionButton>
  );

  /*
   * 한 트리 — 폭이 600 을 넘나들어도 기간·상태·도메인 필터(children)가 같은 자리에 남아 다시 만들어지지 않는다
   * (children 안 입력 상태·포커스 유지). C 에서는 시트 상자, 그 밖에서는 `contents` 로 상자를 없애 한 줄 배치 그대로.
   */
  return (
    <form
      role="search"
      onSubmit={handleSubmit}
      data-admin-filter-bar="1"
      data-admin-filter-layout={compact ? "sheet" : "inline"}
      className={`${compact ? "flex flex-col gap-2" : "flex flex-wrap items-end gap-2"} rounded-ui-rect border border-[var(--admin-console-border)] bg-[var(--admin-console-surface)] p-3 ${className}`.trim()}
    >
      <div
        className={compact ? (sheetOpen ? "fixed inset-0 z-[60] flex flex-col justify-end" : "hidden") : "contents"}
        data-admin-filter-sheet={compact ? (sheetOpen ? "open" : "closed") : undefined}
        onKeyDown={
          compact
            ? (e) => {
                if (e.key === "Escape") setSheetOpen(false);
              }
            : undefined
        }
      >
        {compact ? <div className="absolute inset-0 bg-black/40" onClick={() => setSheetOpen(false)} aria-hidden /> : null}
        <div
          ref={sheetPanelRef}
          role={compact ? "dialog" : undefined}
          aria-modal={compact ? true : undefined}
          aria-label={compact ? tx(ko, "admin_ui_filter_title") : undefined}
          tabIndex={compact ? -1 : undefined}
          className={compact ? "relative flex max-h-[85dvh] flex-col rounded-t-[16px] bg-[var(--admin-console-surface)] outline-none" : "contents"}
        >
          {compact ? (
            <div className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--admin-console-border)] px-4">
              <p className="text-[16px] font-semibold text-[var(--admin-console-fg)]">{tx(ko, "admin_ui_filter_title")}</p>
              <AdminActionButton type="button" variant="quiet" onClick={() => setSheetOpen(false)} className="h-10 px-2">
                {tx(ko, "common_close")}
              </AdminActionButton>
            </div>
          ) : null}
          <div className={compact ? "admin-filter-sheet__body flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3" : "contents"}>
            {periodNode}
            {periodIncompleteNode}
            {statusNode}
            {childrenNode}
          </div>
          {compact ? (
            <div className="flex shrink-0 gap-2 border-t border-[var(--admin-console-border)] px-4 pt-3 pb-[max(0.75rem,var(--safe-bottom))]">
              <div className="flex-1 [&>button]:w-full">{resetButton}</div>
              <AdminActionButton
                type="submit"
                variant="primary"
                className="h-10 flex-1"
                disabled={pending || periodIncomplete}
                data-admin-filter-apply="1"
              >
                {tx(ko, "admin_ui_filter_apply")}
              </AdminActionButton>
            </div>
          ) : null}
        </div>
      </div>
      <div className={compact ? "flex items-end gap-2" : "contents"}>
        {searchNode}
        <div className={compact ? "contents" : "flex items-center gap-1"}>
          {submitButton}
          {compact ? null : resetButton}
        </div>
      </div>
      {compact && hasSheetFilters ? (
        <div className="flex min-w-0 items-center gap-2">
          <AdminActionButton
            type="button"
            variant="secondary"
            onClick={() => setSheetOpen(true)}
            aria-expanded={sheetOpen}
            className="h-10 shrink-0"
            data-admin-filter-open="1"
          >
            {activeChips.length > 0
              ? tx(ko, "admin_ui_filter_open_count", { n: activeChips.length })
              : tx(ko, "admin_ui_filter_open")}
          </AdminActionButton>
          <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {activeChips.map((chip) => (
              <AdminChipButton key={chip} selected onClick={() => setSheetOpen(true)} data-admin-filter-chip="1">
                {chip}
              </AdminChipButton>
            ))}
          </div>
          {activeChips.length > 0 ? resetButton : null}
        </div>
      ) : null}
      {/* 시트가 닫혀 있을 때만 — 시트 안 안내와 동시에 보이지 않는다 */}
      {compact && !sheetOpen ? periodIncompleteNode : null}
    </form>
  );
}
