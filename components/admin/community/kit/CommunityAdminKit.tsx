"use client";

/**
 * 커뮤니티 Admin 화면 공통 틀 (설계 v2 §C-0-1) — 목록 화면 고정 구성:
 * ① 제목 + 설명 1줄 ② 상태 탭(건수) ③ 필터 줄(검색·기간 PHT·상세 필터·초기화) ④ 일괄 처리 줄 ⑤ 표 ⑥ 서버 페이지네이션.
 * 필터·탭·페이지는 URL 쿼리에 둔다 → 상세 진입 후 복귀 시 그대로 유지된다.
 * 조치 시트는 채팅 Admin 과 같은 `AdminChatActionSheet` (2단계 확인·사유·409/404 처리)를 `CommunityActionSheet` 로 쓴다.
 *
 * R7 목록 표준 (신규 — 기존 export 는 그대로 유지):
 * - `useCommunityListQuery` = `useAdminListQuery` + 옛 `period` 프리셋 링크 호환 + `selfHref` + 커뮤니티 API 파라미터(`apiParams`).
 * - `CommunityFilterBar` = `AdminFilterBar` (기간 from/to · 상태 · 도메인 필터 · 검색어 · [조회] · [초기화]).
 * - `CommunityListPagination` = `AdminPagination` (20/50/100 · URL `size`).
 * - `CommunityListBody` = 로딩 / 오류(403 구분 · 기존 목록 유지) / 빈 목록(필터 중 [초기화]) / 표.
 */
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { MessageKey } from "@/lib/i18n/messages";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo, useSyncExternalStore, type ComponentProps, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminToneBadge } from "@/components/admin/ui/AdminToneBadge";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminTabs } from "@/components/admin/ui/AdminTabs";
import { AdminFilterBar, type AdminFilterStatusOption } from "@/components/admin/ui/AdminFilterBar";
import { AdminPagination } from "@/components/admin/ui/AdminPagination";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import {
  ADMIN_LIST_PAGE_SIZES,
  defaultAdminListQuery,
  normalizeAdminListPageSize,
  type AdminListPageSize,
  type AdminListQueryConfig,
} from "@/lib/admin/list-query/admin-list-query";
import { useAdminListQuery, type UseAdminListQueryResult } from "@/lib/admin/list-query/use-admin-list-query";
import { communityAdminListPeriodParams } from "@/lib/admin/community-admin/community-admin-period";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import {
  adminCommunityLabel,
  type AdminCommunityLabelDomain,
} from "@/lib/admin/status-labels/community-status-labels";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { withAdminReturnTo } from "@/lib/admin/admin-operation-return-context";
import { AdminChatActionSheet } from "@/components/admin/chats/AdminChatActionSheet";

export {
  adminChatSheetFetch as communitySheetFetch,
  type AdminChatSheetResult as CommunitySheetResult,
  type AdminChatSheetSettle as CommunitySheetSettle,
  type AdminChatSheetRow as CommunitySheetRow,
} from "@/components/admin/chats/AdminChatActionSheet";

/**
 * 정보 공유 조치 시트 — 채팅 Admin 과 같은 `AdminChatActionSheet`. `moderationReasons` 를 켠 제재 시트(숨기기·삭제·신고 처리·경고·활동 제한)에만
 * 신고 사유 선택지를 붙인다 (설계 v2 §5-4 「L2 확인창+사유(선택지+자유 입력)」 · E2). 해제·철회·설정 저장 시트와 거래 화면은 그대로(자유 입력).
 */
export function CommunityActionSheet({
  moderationReasons = false,
  ...props
}: ComponentProps<typeof AdminChatActionSheet> & { moderationReasons?: boolean }) {
  const { t } = useI18n();
  const options = useMemo(() => COMMUNITY_REASON_OPTION_KEYS.map((key) => t(key)), [t]);
  const reason =
    props.reason === null || !moderationReasons ? props.reason : { ...props.reason, options: props.reason.options ?? options };
  return <AdminChatActionSheet {...props} reason={reason} />;
}

/** 사유 선택지 = 신고 사유와 같은 문구 (스팸·괴롭힘·부적절·개인정보·광고·허위) */
export const COMMUNITY_REASON_OPTION_KEYS = [
  "admin_spam",
  "admin_harassment",
  "admin_inappropriate",
  "admin_privacy",
  "admin_advertising",
  "admin_false_content",
] as const;

/* ───────── URL 상태 ───────── */

export function useCommunityQueryState(opts?: { defaultSize?: AdminListPageSize }) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const get = useCallback((k: string) => sp.get(k) ?? "", [sp]);
  const set = useCallback(
    (patch: Record<string, string | number | null | undefined>, opts?: { keepPage?: boolean }) => {
      const next = new URLSearchParams(sp.toString());
      for (const [k, v] of Object.entries(patch)) {
        if (v === null || v === undefined || v === "") next.delete(k);
        else next.set(k, String(v));
      }
      if (!opts?.keepPage && !("page" in patch)) next.delete("page");
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [pathname, router, sp]
  );
  const reset = useCallback(
    (keep: string[] = []) => {
      const next = new URLSearchParams();
      for (const k of keep) {
        const v = sp.get(k);
        if (v) next.set(k, v);
      }
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [pathname, router, sp]
  );
  /** 현재 목록 URL — 상세로 갈 때 returnTo 로 넘긴다 */
  const selfHref = useMemo(() => {
    const qs = sp.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  }, [pathname, sp]);
  const page = Math.max(1, Number(sp.get("page") ?? 1) || 1);
  /** URL `size` (20/50/100 만, 그 외 기본값) — `CommunityPagination` 의 `onPageSize` 와 함께 쓴다 */
  const size = normalizeAdminListPageSize(sp.get("size"), opts?.defaultSize);
  return { get, set, reset, sp, selfHref, page, size };
}

/* ───────── R7 목록 조회 조건 (AdminFilterBar · AdminPagination) ───────── */

/** 옛 기간 프리셋 키 — 대시보드·다른 화면 딥링크(`?period=7d`) 호환용 추가 키 */
const LEGACY_PERIOD_KEY = "period";

export type CommunityListQueryConfig<E extends string = string> = AdminListQueryConfig<E> & {
  /**
   * [초기화] 후에도 유지할 공통 키 — 상태를 탭으로 보여 주는 화면(`status` 가 탭)에서 `{ status: true }`.
   * 유지하는 키는 `isFiltered`(빈 목록 [초기화] 표시 기준)에서도 빠진다.
   */
  keepOnReset?: { status?: boolean };
};

export type CommunityListQuery<E extends string = string> = UseAdminListQueryResult<E | "period"> & {
  /** 현재 목록 URL — 상세로 갈 때 returnTo 로 넘긴다 */
  selfHref: string;
  /** 옛 `period` 프리셋(today/7d/30d) — 날짜를 직접 고르면 지워진다. 없으면 "" */
  legacyPeriod: string;
  /**
   * 커뮤니티 목록 API 파라미터: `limit`/`offset` + `q` + `status` + 추가 키 + 기간(`period`/`from`/`to`).
   * - `statusKey`/`qKey`: API 키 이름이 다를 때 (예: `tab`)
   * - `period: false`: 기간을 보내지 않는다 / `"dates"`: from/to 만 (period 키 없이)
   * - `omit`: 보내지 않을 추가 키
   */
  apiParams: (opts?: {
    statusKey?: string;
    qKey?: string;
    period?: boolean | "dates";
    omit?: readonly string[];
  }) => URLSearchParams;
};

/**
 * 커뮤니티 목록 조회 조건 — `useAdminListQuery` 를 그대로 쓰고 커뮤니티 API 연결만 더한다.
 * 주소 키: page · size(20/50/100) · status · q · from/to(PHT 날짜) · sort · 추가 키 · (호환) period.
 * `useSearchParams` 를 쓰므로 `<Suspense>` 안에서 렌더한다.
 */
export function useCommunityListQuery<E extends string = string>(
  config: CommunityListQueryConfig<E> = {}
): CommunityListQuery<E> {
  const pathname = usePathname() ?? "";
  const sp = useSearchParams();
  const keepStatus = config.keepOnReset?.status === true;
  const fullConfig = useMemo<AdminListQueryConfig<E | "period">>(
    () => ({
      defaults: config.defaults,
      statuses: config.statuses,
      sorts: config.sorts,
      extraDefaults: config.extraDefaults as Partial<Record<E | "period", string>> | undefined,
      extras: [...(config.extras ?? []).filter((k) => k !== LEGACY_PERIOD_KEY), LEGACY_PERIOD_KEY] as (E | "period")[],
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 내용 비교 (useAdminListQuery 와 같은 규칙)
    [JSON.stringify(config)]
  );
  const lq = useAdminListQuery<E | "period">(fullConfig);
  const legacyRaw = lq.query.extras[LEGACY_PERIOD_KEY as E | "period"] ?? "";
  const legacyPeriod = ["today", "7d", "30d"].includes(legacyRaw) ? legacyRaw : "";
  const { patch, draft, setDraft } = lq;
  /** 「조회」 — 날짜를 직접 고르면 옛 프리셋은 지운다 */
  const submit = useCallback(() => {
    const extras = (draft.from || draft.to ? { [LEGACY_PERIOD_KEY]: "" } : {}) as Partial<Record<E | "period", string>>;
    patch({ q: draft.q, from: draft.from, to: draft.to, extras });
  }, [draft, patch]);
  const def = useMemo(() => defaultAdminListQuery(fullConfig), [fullConfig]);
  /** 「초기화」 — 기본값으로 (keepOnReset 키는 유지, 페이지 크기는 유지) */
  const reset = useCallback(() => {
    if (!keepStatus) {
      lq.reset();
      return;
    }
    setDraft({ q: "", from: "", to: "" });
    patch({ q: "", from: "", to: "", sort: def.sort, extras: def.extras });
  }, [def, keepStatus, lq, patch, setDraft]);
  const isFiltered = useMemo(() => {
    if (!keepStatus) return lq.isFiltered;
    const pick = (x: { q: string; from: string; to: string; sort: string; extras: unknown }) =>
      JSON.stringify([x.q, x.from, x.to, x.sort, x.extras]);
    return pick(def) !== pick(lq.query);
  }, [def, keepStatus, lq.isFiltered, lq.query]);
  const search = sp?.toString() ?? "";
  const selfHref = search ? `${pathname}?${search}` : pathname;
  const { query } = lq;
  const apiParams = useCallback(
    (opts: { statusKey?: string; qKey?: string; period?: boolean | "dates"; omit?: readonly string[] } = {}) => {
      const out = new URLSearchParams();
      out.set("limit", String(query.size));
      out.set("offset", String((query.page - 1) * query.size));
      if (query.status) out.set(opts.statusKey ?? "status", query.status);
      if (query.q) out.set(opts.qKey ?? "q", query.q);
      if (query.sort) out.set("sort", query.sort);
      for (const [k, v] of Object.entries(query.extras) as [string, string][]) {
        if (k === LEGACY_PERIOD_KEY || !v || opts.omit?.includes(k)) continue;
        out.set(k, v);
      }
      if (opts.period !== false) {
        const p = communityAdminListPeriodParams({ period: legacyPeriod, from: query.from, to: query.to });
        if (opts.period === "dates") {
          if (p.from) out.set("from", p.from);
          if (p.to) out.set("to", p.to);
        } else {
          out.set("period", p.period);
          if (p.from) out.set("from", p.from);
          if (p.to) out.set("to", p.to);
        }
      }
      return out;
    },
    [legacyPeriod, query]
  );
  return { ...lq, submit, reset, isFiltered, selfHref, legacyPeriod, apiParams };
}

const LEGACY_PERIOD_LABEL: Record<string, MessageKey> = {
  today: "admin_community_period_today",
  "7d": "admin_community_period_7d",
  "30d": "admin_community_period_30d",
};

/**
 * 목록 필터 바 — `AdminFilterBar` 를 커뮤니티 조회 조건에 연결한다.
 * 상태 선택은 즉시 적용, 검색어·기간은 [조회]/Enter. [초기화] 는 모든 조건(추가 키 포함)을 기본값으로.
 */
export function CommunityFilterBar<E extends string = string>({
  lq,
  status,
  searchPlaceholder,
  showPeriod = true,
  showSearch = true,
  pending = false,
  requireCompletePeriod = false,
  children,
}: {
  lq: CommunityListQuery<E>;
  status?: { options: readonly AdminFilterStatusOption[]; label?: string };
  searchPlaceholder?: string;
  showPeriod?: boolean;
  showSearch?: boolean;
  pending?: boolean;
  /** 돈 화면 — 시작·종료일 둘 다(또는 둘 다 비움) · 시작 ≤ 종료 (`AdminFilterBar` 같은 이름 · D-12) */
  requireCompletePeriod?: boolean;
  /** 도메인 특수 필터 — `CommunityFilterField` + `CommunitySelect` (즉시 적용은 `lq.setExtra`) */
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const legacyKey = lq.legacyPeriod ? LEGACY_PERIOD_LABEL[lq.legacyPeriod] : undefined;
  return (
    <AdminFilterBar
      ko
      draft={lq.draft}
      onDraftChange={lq.setDraft}
      onSubmit={lq.submit}
      onReset={lq.reset}
      status={status ? { value: lq.query.status, onChange: lq.setStatus, options: status.options, label: status.label } : undefined}
      showPeriod={showPeriod}
      showSearch={showSearch}
      searchPlaceholder={searchPlaceholder}
      pending={pending}
      requireCompletePeriod={requireCompletePeriod}
    >
      {showPeriod && lq.legacyPeriod && !lq.query.from && !lq.query.to ? (
        <CommunityFilterField label={t("admin_community_period_label_pht")}>
          <span className="flex h-10 items-center gap-2 text-[13px] text-sam-fg">
            {legacyKey ? t(legacyKey) : null}
            <AdminActionButton
              variant="quiet"
              size="sm"
              className="h-auto! px-1!"
              onClick={() => lq.patch({ extras: { period: "" } as Partial<Record<E | "period", string>> })}
            >
              {t("admin_community_kit_filter_clear")}
            </AdminActionButton>
          </span>
        </CommunityFilterField>
      ) : null}
      {children}
    </AdminFilterBar>
  );
}

/** 목록 하단 페이지네이션 — 「총 N건」 · 이전/번호/다음 · 페이지당 20/50/100 (URL `size`). total 을 모르면 숨긴다. */
export function CommunityListPagination<E extends string = string>({
  lq,
  total,
  disabled = false,
}: {
  lq: CommunityListQuery<E>;
  total: number | null | undefined;
  disabled?: boolean;
}) {
  if (typeof total !== "number" || total <= 0) return null;
  return (
    <AdminPagination
      ko
      page={lq.query.page}
      size={lq.query.size}
      total={total}
      onPageChange={lq.setPage}
      onSizeChange={lq.setSize}
      disabled={disabled}
    />
  );
}

/** 목록 빈 상태 — 조건이 걸려 있으면 「조건에 맞는 항목이 없습니다」 + [초기화] */
export function CommunityListEmpty<E extends string = string>({
  lq,
  message,
  filteredMessage,
}: {
  lq?: CommunityListQuery<E> | null;
  /** 조건이 없을 때 문구 */
  message?: string;
  /** 조건이 걸렸을 때 문구 (생략 시 표준 문구) */
  filteredMessage?: string;
}) {
  if (lq?.isFiltered) return <AdminEmptyState ko message={filteredMessage} onReset={lq.reset} />;
  return <AdminEmptyState ko message={message} />;
}

/** `useCommunityAdminJson` 의 상태와 같은 모양 (kit 이 data 훅에 의존하지 않도록 구조만) */
export type CommunityListLoadState =
  | { status: "loading"; data: unknown }
  | { status: "ok"; data: unknown }
  | { status: "error"; data: unknown; code: string; httpStatus: number };

/**
 * 목록 본문 4상태 — 로딩(처음만) · 오류(403 은 권한 없음, 기존 목록이 있으면 오류 안내 + 기존 목록 유지) ·
 * 빈 목록(필터 중 [초기화]) · 표.
 */
export function CommunityListBody<E extends string = string>({
  state,
  empty,
  lq,
  onRetry,
  emptyMessage,
  filteredEmptyMessage,
  children,
}: {
  state: CommunityListLoadState;
  /** 표시할 행이 없는지 */
  empty: boolean;
  lq?: CommunityListQuery<E> | null;
  onRetry: () => void;
  emptyMessage?: string;
  filteredEmptyMessage?: string;
  children: ReactNode;
}) {
  /** R5 D18: 로딩·실패 안내도 앱 언어로 (영어 어드민에 한국어가 보이던 결함) */
  const { language } = useI18n();
  const ko = language !== "en";
  const hasData = state.data !== null && state.data !== undefined;
  if (state.status === "loading" && !hasData) return <AdminLoadingState ko={ko} />;
  if (state.status === "error" && (!hasData || empty)) {
    return <AdminErrorState ko={ko} code={state.code} httpStatus={state.httpStatus} onRetry={onRetry} />;
  }
  return (
    <>
      {state.status === "error" ? (
        <AdminErrorState ko={ko} code={state.code} httpStatus={state.httpStatus} onRetry={onRetry} />
      ) : null}
      {empty ? <CommunityListEmpty lq={lq} message={emptyMessage} filteredMessage={filteredEmptyMessage} /> : children}
    </>
  );
}

export function communityDetailHref(href: string, returnTo: string): string {
  return withAdminReturnTo(href, returnTo);
}

function subscribeAdminLocation(onChange: () => void): () => void {
  window.addEventListener("popstate", onChange);
  return () => window.removeEventListener("popstate", onChange);
}
const readAdminLocation = () => `${window.location.pathname}${window.location.search}`;
const readAdminLocationOnServer = () => "";

/**
 * 지금 화면 주소(경로+쿼리) — 다른 화면으로 갈 때 returnTo 로 넘겨 「돌아오기」가 이 화면·필터로 오게 한다.
 * `useSearchParams` 를 쓰지 않아 Suspense 경계가 없는 곳(시트·공용 패널)에서도 쓸 수 있다.
 * 그릴 때마다 지금 주소를 읽는다(필터를 바꿔 목록이 다시 그려지면 새 주소) · 서버·hydration 첫 값은 빈 값.
 * (정보 공유 단독 운영 1단계 · 2026-12-01)
 */
export function useCurrentAdminHref(): string {
  return useSyncExternalStore(subscribeAdminLocation, readAdminLocation, readAdminLocationOnServer);
}

/** returnTo 가 비어 있으면 원래 주소 그대로 */
export function adminHrefWithReturn(href: string, returnTo: string): string {
  return returnTo ? withAdminReturnTo(href, returnTo) : href;
}

/**
 * 「돌아오기」가 붙은 링크 props — 보통 클릭 때 그 순간 주소로 returnTo 를 만들어 이동한다
 * (필터를 바꾼 직후 같은 행이 남아 있어도 새 필터로 돌아옴 · 재감사 낮음 1). 새 탭·가운데 클릭은 그릴 때 주소 href 를 쓴다.
 */
export function useAdminReturnLink(): (href: string) => { href: string; onClick: (e: ReactMouseEvent<HTMLAnchorElement>) => void } {
  const router = useRouter();
  const selfHref = useCurrentAdminHref();
  return useCallback(
    (href: string) => ({
      href: adminHrefWithReturn(href, selfHref),
      onClick: (e: ReactMouseEvent<HTMLAnchorElement>) => {
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        router.push(withAdminReturnTo(href, `${window.location.pathname}${window.location.search}`));
      },
    }),
    [router, selfHref]
  );
}

/* ───────── 목록 화면 틀 ───────── */

export function CommunityListShell({
  title,
  description,
  actions,
  tabs,
  filters,
  filterBar,
  bulkBar,
  banner,
  children,
  footer,
}: {
  title: string;
  /** 업무 목적 1줄 — 기술 설명 금지 */
  description?: string;
  /** 제목 오른쪽 (예: 「공지 작성」, 「새로고침」) */
  actions?: ReactNode;
  tabs?: ReactNode;
  filters?: ReactNode;
  /** 표준 필터 바 (`CommunityFilterBar`) — 자체 테두리가 있어 감싸지 않는다 */
  filterBar?: ReactNode;
  bulkBar?: ReactNode;
  banner?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div data-community-admin-list="1" className="space-y-3">
      <header className="flex flex-wrap items-start justify-between gap-3">
        {/* 표준 페이지 헤더 (AdminPageHeader) — 목록 셸 간격(space-y-3)에 맞춰 헤더 자체 하단 여백은 뺀다 */}
        <div className="min-w-0 flex-1 [&>[data-admin-page-header]]:mb-0">
          <AdminPageHeader title={title} description={description} />
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </header>
      {banner}
      {tabs}
      {filters ? (
        <div className="flex flex-wrap items-end gap-2 rounded-ui-rect border border-sam-border bg-sam-surface p-3">
          {filters}
        </div>
      ) : null}
      {filterBar}
      {bulkBar}
      <div className="overflow-hidden rounded-ui-rect border border-sam-border bg-sam-surface">{children}</div>
      {footer}
    </div>
  );
}

export type CommunityTab = { value: string; label: string; count?: number | null };

export function CommunityTabs({
  tabs,
  value,
  onChange,
}: {
  tabs: CommunityTab[];
  value: string;
  onChange: (v: string) => void;
}) {
  const { t } = useI18n();
  return (
    <AdminTabs
      ariaLabel={t("admin_community_kit_status_aria")}
      tabs={tabs.map((tab) => ({ id: tab.value, label: tab.label, count: typeof tab.count === "number" ? tab.count : null }))}
      value={value}
      syncUrl={false}
      onChange={onChange}
    />
  );
}

/* ───────── 필터 요소 ───────── */

const FIELD = "rounded-ui-rect border border-sam-border bg-sam-surface px-2.5 py-1.5 text-[13px] text-sam-fg outline-none focus:border-sam-primary";

export function CommunityFilterField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex min-w-[8rem] flex-col gap-1 text-[12px] font-medium text-sam-muted">
      {label}
      {children}
    </label>
  );
}

export function CommunitySearchInput({
  value,
  onCommit,
  placeholder,
}: {
  value: string;
  onCommit: (v: string) => void;
  placeholder: string;
}) {
  return (
    <form
      className="flex"
      onSubmit={(e) => {
        e.preventDefault();
        const v = String(new FormData(e.currentTarget).get("q") ?? "").trim();
        onCommit(v);
      }}
    >
      <input name="q" defaultValue={value} key={value} placeholder={placeholder} className={`${FIELD} w-56`} />
      <AdminActionButton type="submit" variant="secondary" size="sm" className="ml-1">
        {adminCta("search", true)}
      </AdminActionButton>
    </form>
  );
}

export function CommunitySelect({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className={FIELD}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export const COMMUNITY_PERIOD_OPTIONS: readonly { value: string; labelKey: MessageKey }[] = [
  { value: "", labelKey: "admin_community_period_all" },
  { value: "today", labelKey: "admin_community_period_today" },
  { value: "7d", labelKey: "admin_community_period_7d" },
  { value: "30d", labelKey: "admin_community_period_30d" },
  { value: "custom", labelKey: "admin_community_period_custom" },
];

/** 기간 — 필리핀 시간 날짜. 서버가 Asia/Manila [from, to) 로 바꾼다. */
export function CommunityPeriodFilter({
  period,
  from,
  to,
  onChange,
}: {
  period: string;
  from: string;
  to: string;
  onChange: (v: { period: string; from: string; to: string }) => void;
}) {
  const { t } = useI18n();
  return (
    <CommunityFilterField label={t("admin_community_period_label_pht")}>
      <div className="flex flex-wrap items-center gap-1">
        <CommunitySelect
          value={period}
          onChange={(p) => onChange({ period: p, from: p === "custom" ? from : "", to: p === "custom" ? to : "" })}
          options={COMMUNITY_PERIOD_OPTIONS.map((o) => ({ value: o.value, label: t(o.labelKey) }))}
        />
        {period === "custom" ? (
          <>
            <input type="date" value={from} onChange={(e) => onChange({ period, from: e.target.value, to })} className={FIELD} />
            <span className="text-sam-muted">~</span>
            <input type="date" value={to} onChange={(e) => onChange({ period, from, to: e.target.value })} className={FIELD} />
          </>
        ) : null}
      </div>
    </CommunityFilterField>
  );
}

export function CommunityResetFilters({ onReset }: { onReset: () => void }) {
  const { t } = useI18n();
  return (
    <AdminActionButton variant="quiet" size="sm" onClick={onReset}>
      {t("admin_community_kit_reset_filters")}
    </AdminActionButton>
  );
}

/* ───────── 표 셀 ───────── */

export function CommunityStatusBadge({
  domain,
  value,
  ko = true,
}: {
  domain: AdminCommunityLabelDomain;
  value: string | null | undefined;
  ko?: boolean;
}) {
  const l = adminCommunityLabel(domain, value, ko);
  return <AdminToneBadge tone={l.tone}>{l.label}</AdminToneBadge>;
}

/** 누가 — 닉네임 + DIBAY ID + 작성자 조회 링크 */
export function CommunityAuthorCell({
  userId,
  nickname,
  handle,
  origin,
  sourceName,
}: {
  userId: string | null | undefined;
  nickname?: string | null;
  handle?: string | null;
  origin?: string | null;
  /** 외부 수집 글 출처 사이트명 */
  sourceName?: string | null;
}) {
  const { t } = useI18n();
  const returnLink = useAdminReturnLink();
  if (origin === "imported") {
    return (
      <span className="flex flex-col">
        <span className="font-medium text-sam-fg">{t("admin_community_kit_imported")}</span>
        {sourceName ? <span className="sam-text-xxs text-sam-muted">{t("admin_community_kit_source", { name: sourceName })}</span> : null}
      </span>
    );
  }
  if (origin === "admin") {
    return <span className="font-medium text-sam-fg">{t("admin_community_kit_ops_team")}</span>;
  }
  if (!userId) return <span className="text-sam-muted">—</span>;
  return (
    <span className="flex flex-col">
      <Link
        {...returnLink(`/admin/community/members/${encodeURIComponent(userId)}`)}
        className="font-medium text-sam-primary hover:underline"
      >
        {nickname?.trim() || t("admin_community_kit_no_name")}
      </Link>
      {handle ? <span className="sam-text-xxs text-sam-muted">@{handle}</span> : null}
    </span>
  );
}

/** 언제 — 상대 시간 + 마우스 올리면 필리핀 절대 시각 */
export function CommunityTimeCell({ iso, absolute = false }: { iso: string | null | undefined; absolute?: boolean }) {
  const { t } = useI18n();
  if (!iso) return <span className="text-sam-muted">—</span>;
  const abs = `${formatAdminManilaDateTime(iso)} PHT`;
  if (absolute) return <span className="whitespace-nowrap">{abs}</span>;
  return (
    <time dateTime={iso} title={abs} className="whitespace-nowrap">
      {relativeTime(iso, t)}
    </time>
  );
}

function relativeTime(iso: string, t: (key: MessageKey, vars?: Record<string, string | number>) => string): string {
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms)) return "—";
  const m = Math.floor(ms / 60_000);
  if (m < 1) return t("admin_community_kit_just_now");
  if (m < 60) return t("admin_community_kit_minutes_ago", { n: m });
  const h = Math.floor(m / 60);
  if (h < 24) return t("admin_community_kit_hours_ago", { n: h });
  const d = Math.floor(h / 24);
  if (d < 30) return t("admin_community_kit_days_ago", { n: d });
  return formatAdminManilaDateTime(iso).slice(0, 10);
}

/* ───────── 페이지네이션 (서버) ───────── */

/**
 * (기존 API) 서버 페이지네이션. 총 건수를 알면 표준 `AdminPagination`(번호·「총 N건」)으로 그리고,
 * `onPageSize` 를 주면 페이지당 20/50/100 선택도 보인다 (URL `size` — `useCommunityQueryState().size`).
 * 새 화면은 `useCommunityListQuery` + `CommunityListPagination` 을 쓴다.
 */
export function CommunityPagination({
  page,
  pageSize,
  total,
  onPage,
  onPageSize,
  disabled = false,
}: {
  page: number;
  pageSize: number;
  /** 총 건수를 모르면 null — 「다음」은 hasMore 로 판단 */
  total: number | null;
  onPage: (p: number) => void;
  hasMore?: boolean;
  /** 페이지당 건수 변경 (20/50/100) — 생략하면 선택을 숨긴다 */
  onPageSize?: (size: AdminListPageSize) => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  if (total !== null) {
    const isStd = (ADMIN_LIST_PAGE_SIZES as readonly number[]).includes(pageSize);
    return (
      <AdminPagination
        ko
        page={page}
        size={pageSize as AdminListPageSize}
        total={total}
        onPageChange={onPage}
        onSizeChange={isStd ? onPageSize : undefined}
        disabled={disabled}
      />
    );
  }
  return (
    <div className="flex items-center justify-between gap-2 px-1 text-[13px] text-sam-muted">
      <span>{t("admin_community_kit_page_n", { n: page })}</span>
      <div className="flex gap-1">
        <AdminActionButton variant="secondary" size="sm" disabled={disabled || page <= 1} onClick={() => onPage(page - 1)}>
          {t("admin_community_kit_page_prev")}
        </AdminActionButton>
        <AdminActionButton variant="secondary" size="sm" disabled={disabled} onClick={() => onPage(page + 1)}>
          {t("admin_community_kit_page_next")}
        </AdminActionButton>
      </div>
    </div>
  );
}

/* ───────── 표 ───────── */

export function CommunityTable({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div data-admin-mgmt-table-viewport="1" className="overflow-x-auto">
      <table className="w-full border-collapse text-[13px]">
        <thead>
          <tr className="border-b border-sam-border bg-sam-app text-left text-[12px] text-sam-muted">
            {head.map((h) => (
              <th key={h} className="whitespace-nowrap px-3 py-2 font-semibold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export const COMMUNITY_TD = "px-3 py-2 align-top";

/** 상세 시트·페이지 고정 구성 ① 대상 요약 카드 */
export function CommunitySummaryCard({ rows }: { rows: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="grid gap-2 rounded-ui-rect border border-sam-border bg-sam-app p-3 text-[13px] sm:grid-cols-2">
      {rows.map((r) => (
        <div key={r.label} className="grid grid-cols-[6.5rem_1fr] gap-2">
          <dt className="text-sam-muted">{r.label}</dt>
          <dd className="min-w-0 text-sam-fg [overflow-wrap:anywhere]">{r.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** ② 조치 이력 타임라인 */
export function CommunityTimeline({
  items,
  emptyText,
}: {
  items: { id: string; at: string; actor: string; action: string; reason?: string | null }[];
  emptyText?: string;
}) {
  const { t } = useI18n();
  if (items.length === 0) return <p className="text-[13px] text-sam-muted">{emptyText ?? t("admin_community_kit_no_actions")}</p>;
  return (
    <ol className="space-y-2">
      {items.map((it) => (
        <li key={it.id} className="rounded-ui-rect border border-sam-border-soft bg-sam-surface px-3 py-2 text-[13px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-sam-fg">{it.action}</span>
            <span className="text-sam-muted">{formatAdminManilaDateTime(it.at)} PHT · {it.actor}</span>
          </div>
          {it.reason ? <p className="mt-1 whitespace-pre-wrap text-sam-muted">{t("admin_community_kit_reason", { reason: it.reason })}</p> : null}
        </li>
      ))}
    </ol>
  );
}
