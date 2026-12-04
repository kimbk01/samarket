"use client";

/**
 * 전체 광고 (설계 v4 plan-v4.html §6-2) — 모든 광고를 한 표에서 걸러 보고, 행에서 바로 수정·일시중지·복사·종료·삭제를 한다.
 * 거름 순서(§5-3): 도메인 → 자리 → 상태(진행 중 / 종료·반려 / 삭제됨) → 광고주 → 검색. 값은 주소 쿼리(`?domain=`·`?group=`·
 * `?statusGroup=`·`?advertiserClass=`·`?q=`) — 광고 현황 숫자 링크의 `?status=`·`?currency=`·`?from=` 도 그대로 받는다.
 * 칸: 체크 · 그림 · 광고 · 자리 · 광고주 · 기간(PHT + 남은 날) · 결제 · 상태 · 노출·누름 · [수정][일시중지/재개][⋯ 복사·종료·삭제].
 * 버튼 켜짐·흐림 = 상세와 같은 판정 표(`resolveAdsConsoleButtons`) · 흐리면 바로 아래 이유 한 줄.
 * 여러 개 한 번에: 체크 → 일시중지 / 종료 / 삭제 — 확인창에 개수·돈 합계, 서버가 단건 조치를 한 건씩 부른다(`/action/bulk`).
 */
import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";
import Link from "next/link";
import { adsConsoleIntroLocaleNoteKey } from "@/lib/admin/ads-console/intro-locale-note";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminActionButton, AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { AdminGuardedButton } from "@/components/admin/ui/AdminGuardedButton";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { AdminPagination } from "@/components/admin/ui/AdminPagination";
import { AdminToneBadge } from "@/components/admin/ui/AdminToneBadge";
import type { MessageKey } from "@/lib/i18n/messages";
import type { AdsConsoleButton, AdsConsoleRow } from "@/lib/admin/ads-console/types";
import {
  ADS_CONSOLE_ADVERTISER_CLASSES,
  ADS_CONSOLE_DOMAINS,
  ADS_CONSOLE_KIND_GROUPS,
  ADS_CONSOLE_STATUS_GROUPS,
  isAdsConsoleStatus,
} from "@/lib/admin/ads-console/types";
import { adsConsoleDetailHref } from "@/lib/admin/ads-console/kinds";
import {
  adsConsoleEndHasRefundChoice,
  adsConsoleMatrixInputOf,
  resolveAdsConsoleButtons,
} from "@/lib/admin/ads-console/action-matrix";
import { ADS_CONSOLE_ACTION_URL, adsConsoleIsReasonKey } from "@/lib/admin/ads-console/delete-flow";
import {
  ADS_CONSOLE_OUT_OF_SCOPE_MESSAGE_KEY,
  isAdsConsoleOutOfScopeError,
  withAdsConsoleActionScope,
} from "@/lib/admin/ads-console/action-scope";
import { adsConsoleDaysLeft } from "@/lib/admin/ads-console/list-model";
import {
  ADS_CONSOLE_BULK_MAX,
  ADS_CONSOLE_BULK_URL,
  adsConsoleBulkBody,
  adsConsoleBulkMoneyTotal,
  adsConsoleBulkNeedsFault,
  adsConsoleBulkSplit,
  type AdsConsoleBulkAction,
} from "@/lib/admin/ads-console/bulk-actions";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import type { AdminActionKind } from "@/lib/admin/operator-ux/admin-action-levels";
import type { AdminAdDeleteFault } from "@/lib/admin/ads-delete/admin-ad-delete-contract";
import { adsConsoleWriteGuardPath, useAdsConsoleWriteGuard } from "@/components/admin/ads-console/use-ads-console-write-guard";
import { useAdsConsoleDelete, type AdsConsoleDeleteResult } from "@/components/admin/ads-console/use-ads-console-delete";
import { AdsConsoleActionPanel, pickPreviewRefund, type AdsConsoleChoice } from "@/components/admin/ads-console/AdsConsoleActionPanel";
import {
  adsConsoleActionKey,
  adsConsoleAdvertiserNameKey,
  adsConsoleClassKey,
  adsConsoleDomainKey,
  adsConsoleGroupKey,
  adsConsoleLocationLabel,
  adsConsoleStatusKey,
  adsConsoleStatusTone,
  formatAdsConsoleMoney,
  formatAdsConsolePeriod,
} from "@/lib/admin/ads-console/display";
import type { AdminListPageSize } from "@/lib/admin/list-query/admin-list-query";
import { formatAdminNumber } from "@/lib/admin/ui-standard/admin-format";
import {
  ADS_CONSOLE_PAGE_CLASS,
  AdsConsoleFilterField,
  AdsConsoleFilterPanel,
  AdsConsoleFilterRow,
} from "@/components/admin/ads-console/AdsConsoleFilters";
import { AdsConsoleDomainLockNote } from "@/components/admin/ads-console/AdsConsoleDomainLockNote";
import { adsConsoleLockedNewHref, adsConsoleScopedHref, type AdsConsoleLockedDomain, ADS_CONSOLE_LOCKED_DOMAIN_GROUPS } from "@/lib/admin/ads-console/domain-lock";
import { useAdminToast } from "@/components/admin/ui/AdminToastHost";
import { adminOperatorErrorMessage } from "@/lib/admin/operator-ux/operator-labels";

const k = (s: string) => s as MessageKey;

/** 거름 순서 (설계 v4 §5-3·§6-2) */
const FILTERS = [
  { param: "domain", labelKey: "ads_console_filter_domain", values: ADS_CONSOLE_DOMAINS, key: adsConsoleDomainKey },
  { param: "group", labelKey: "ads_v4_a_filter_placement", values: ADS_CONSOLE_KIND_GROUPS, key: adsConsoleGroupKey },
  {
    param: "statusGroup",
    labelKey: "ads_console_filter_status",
    values: ADS_CONSOLE_STATUS_GROUPS,
    key: (g: string) => k(`ads_v4_a_status_group_${g}`),
  },
  { param: "advertiserClass", labelKey: "ads_console_filter_advertiser", values: ADS_CONSOLE_ADVERTISER_CLASSES, key: adsConsoleClassKey },
] as const;

const BULK_CONFIRM: Record<AdsConsoleBulkAction, AdminActionKind> = { pause: "pause", end: "end", delete: "adBulkDelete" };
const ROW_CONFIRM: Record<"pause" | "resume" | "end", AdminActionKind> = { pause: "pause", resume: "adResume", end: "end" };

type Row = AdsConsoleRow & { family?: string | null };

type ListResponse = {
  ok?: boolean;
  error?: string;
  total?: number;
  page?: number;
  size?: number;
  rows?: Row[];
  truncated?: boolean;
  homeBannersFailed?: boolean;
};

async function postJson(url: string, body: unknown): Promise<{ ok: boolean; status: number; body: Record<string, unknown> }> {
  const res = await fetch(url, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: res.ok && j.ok === true, status: res.status, body: j };
}

/** 행 버튼 — 상세와 같은 판정 표: [수정] [일시중지/재개] [⋯ 복사 · 종료 · 삭제(또는 되살리기)] */
export function adsConsoleListRowButtons(row: Row): {
  edit: AdsConsoleButton | null;
  toggle: AdsConsoleButton | null;
  menu: AdsConsoleButton[];
} {
  const all = resolveAdsConsoleButtons(adsConsoleMatrixInputOf(row));
  const find = (a: string) => all.find((b) => b.action === a) ?? null;
  const toggle = row.status === "paused" ? find("resume") : find("pause");
  const menu = (["copy", "end", "delete", "undelete"] as const).map(find).filter((b): b is AdsConsoleButton => b != null);
  return { edit: find("edit"), toggle, menu };
}
/** DIPICK 행의 판 — 목록 API 가 붙인 값(광고 감사 2026-12-01). 없으면 보내지 않고 서버가 판 필요(400)로 멈춘다 */
function versionPayload(row: { version?: { lifecycle: string; updatedAt: string } | null }): Record<string, string> {
  return row.version ? { expectedLifecycle: row.version.lifecycle, expectedUpdatedAt: row.version.updatedAt } : {};
}


/**
 * `lockedDomain` = 범위판(정보 공유 작업 공간 `/admin/community/ads`) — 요청에 항상 `domain=<고정값>` · 도메인 거름 줄 숨김 ·
 * 「광고 등록」은 범위판 등록 화면으로. 없으면 공통 화면(`/admin/advertising/ads`) 동작 그대로.
 */
/** 범위판 목록 제목·설명 = 그 서비스 메뉴 이름 (어드민 감사 6단계: 마켓·배달 추가 · 메뉴 이름 = 화면 제목) */
const LOCKED_LIST_TITLE_KEY: Readonly<Record<AdsConsoleLockedDomain, MessageKey>> = {
  community: "admin_menu_community_ads_list",
  trade: "admin_menu_community_ads_list",
  delivery: "admin_menu_delivery_ads_scope_list",
};
const LOCKED_LIST_DESC_KEY: Readonly<Record<AdsConsoleLockedDomain, MessageKey>> = {
  community: "admin_info_share_ads_list_desc",
  trade: "admin_ads_scope_list_desc_trade",
  delivery: "admin_ads_scope_list_desc_delivery",
};

export function AdsConsoleListPage({ lockedDomain }: { lockedDomain?: AdsConsoleLockedDomain } = {}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const lang = ko ? "ko" : "en";
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const query = sp.toString();
  const [data, setData] = useState<ListResponse | null>(null);
  const [error, setError] = useState<{ code: string; status?: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [qDraft, setQDraft] = useState(sp.get("q") ?? "");
  const toast = useAdminToast();
  const setResult = useCallback(
    (r: AdsConsoleDeleteResult) => {
      if (r.ok) toast.success(r.message);
      else toast.error(r.message ?? adminOperatorErrorMessage(r.code, ko));
    },
    [toast, ko]
  );
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [endTarget, setEndTarget] = useState<{ row: Row; refund: number | null | undefined } | null>(null);
  const [bulkFault, setBulkFault] = useState<{ action: AdsConsoleBulkAction; fault: AdminAdDeleteFault | null } | null>(null);
  const writeGuard = useAdsConsoleWriteGuard();

  const setParams = useCallback(
    (patch: Record<string, string | null>) => {
      const next = new URLSearchParams(query);
      for (const [key, v] of Object.entries(patch)) {
        if (v) next.set(key, v);
        else next.delete(key);
      }
      if (!("page" in patch)) next.delete("page");
      const s = next.toString();
      router.replace(s ? `${pathname}?${s}` : pathname);
    },
    [pathname, query, router]
  );

  /** 거름을 빠르게 바꾸면 앞 요청을 끊고, 늦게 온 옛 응답이 새 결과를 덮지 않게 한다 */
  const inflightRef = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    inflightRef.current?.abort();
    const ctrl = new AbortController();
    inflightRef.current = ctrl;
    setLoading(true);
    setError(null);
    try {
      const q = new URLSearchParams(query);
      q.set("lang", lang);
      if (lockedDomain) {
        q.set("domain", lockedDomain);
        // 범위판 밖 종류(주소 `group=`)는 무시 — 선택 표시(「전체」)와 목록을 맞춘다
        const g = q.get("group");
        if (g && !ADS_CONSOLE_LOCKED_DOMAIN_GROUPS[lockedDomain].includes(g)) q.delete("group");
      }
      const res = await fetch(`/api/admin/ads-console/list?${q.toString()}`, {
        credentials: "include",
        cache: "no-store",
        signal: ctrl.signal,
      });
      const j = (await res.json().catch(() => ({}))) as ListResponse;
      if (ctrl.signal.aborted) return;
      if (!res.ok || !j.ok) {
        setError({ code: j.error ?? "load_failed", status: res.status });
        return;
      }
      setData(j);
      setSelected(new Set());
      setOpenMenu(null);
    } catch {
      if (ctrl.signal.aborted) return;
      setError({ code: "network_error" });
    } finally {
      if (inflightRef.current === ctrl) {
        inflightRef.current = null;
        setLoading(false);
      }
    }
  }, [query, lang, lockedDomain]);

  useEffect(() => {
    void load();
  }, [load]);

  /** 삭제·되살리기 = 상세와 같은 흐름 · 성공하면 목록을 다시 읽는다 */
  const deleteFlow = useAdsConsoleDelete({ onDone: load, onResult: setResult, scope: lockedDomain });

  useEffect(() => () => inflightRef.current?.abort(), []);

  useEffect(() => {
    setQDraft(sp.get("q") ?? "");
  }, [sp]);

  const rows = useMemo(() => data?.rows ?? [], [data]);
  const size = (Number(sp.get("size")) || 20) as AdminListPageSize;
  const page = Math.max(1, Number(sp.get("page")) || 1);
  const nowMs = Date.now();
  const rowKey = (r: Pick<Row, "kind" | "id">) => `${r.kind}:${r.id}`;
  const selectedRows = useMemo(() => rows.filter((r) => selected.has(`${r.kind}:${r.id}`)), [rows, selected]);
  const legacyStatus = sp.get("status");

  const actionLabel = useCallback(
    (b: Pick<AdsConsoleButton, "action" | "labelKey">) => t(b.labelKey ? k(b.labelKey) : adsConsoleActionKey(b.action)),
    [t]
  );

  const failMessage = useCallback(
    (status: number, body: Record<string, unknown>): AdsConsoleDeleteResult => ({
      ok: false,
      code: typeof body.error === "string" && body.error ? body.error : `http_${status}`,
      message: isAdsConsoleOutOfScopeError(body)
        ? t(ADS_CONSOLE_OUT_OF_SCOPE_MESSAGE_KEY)
        : adsConsoleIsReasonKey(body.reasonKey)
          ? t(k(body.reasonKey))
          : undefined,
    }),
    [t]
  );

  /** 단건 조치 (일시중지·재개·종료) — 확인창(사유) → 통합 조치 API */
  const runRowAction = useCallback(
    async (row: Row, action: "pause" | "resume" | "end", extra?: { endReason?: string; summary?: string }) => {
      if (!writeGuard.allowed(row.kind, action, extra?.endReason)) {
        setResult({
          ok: false,
          code: "forbidden",
          message: writeGuard.reason(row.kind, action, extra?.endReason) ?? t("admin_access_no_permission_for_action"),
        });
        return;
      }
      const label = t(adsConsoleActionKey(action));
      const confirmed = await confirmAdminAction({
        ko,
        action: ROW_CONFIRM[action],
        destructive: action === "end",
        title: t(k("ads_console_dialog_title"), { action: label, title: row.title || t(k("ads_console_unnamed_ad")) }),
        description: extra?.summary,
        confirmLabel: label,
        reasonPlaceholder: t(k("ads_console_dialog_reason_placeholder")),
      });
      if (!confirmed.ok) return;
      setBusy(true);
      try {
        const r = await postJson(
          ADS_CONSOLE_ACTION_URL,
          withAdsConsoleActionScope(
            {
              kind: row.kind,
              id: row.id,
              action,
              payload: {
                reason: confirmed.reason ?? "",
                lang,
                ...(extra?.endReason ? { endReason: extra.endReason } : {}),
                // DIPICK = 목록에서 본 판(광고 감사 2026-12-01 · 서버가 DB 현재값으로 채우지 않는다)
                ...versionPayload(row),
              },
            },
            lockedDomain
          )
        );
        if (!r.ok) setResult(failMessage(r.status, r.body));
        else {
          setEndTarget(null);
          setResult({ ok: true, message: t(k("ads_v4_a_row_done"), { action: label }) });
        }
        await load();
      } catch {
        setResult({ ok: false, code: "network_error" });
      } finally {
        setBusy(false);
      }
    },
    [writeGuard, t, ko, lang, load, failMessage, lockedDomain, setResult]
  );

  /** 종료 — 회원·매장 광고는 사유(운영 → 환급 / 광고주 → 0)와 환급 미리보기를 먼저 고른다(상세와 같은 고르기 칸) */
  const startEnd = useCallback(
    async (row: Row) => {
      if (adsConsoleEndHasRefundChoice(row.kind) && row.advertiserClass !== "operator") {
        setEndTarget({ row, refund: undefined });
        return;
      }
      await runRowAction(row, "end");
    },
    [runRowAction]
  );

  const previewEnd = useCallback(async () => {
    const target = endTarget?.row;
    if (!target) return;
    let refund: number | null = null;
    try {
      const r = await postJson(
        ADS_CONSOLE_ACTION_URL,
        withAdsConsoleActionScope(
          { kind: target.kind, id: target.id, action: "preview_end", payload: { lang, ...versionPayload(target) } },
          lockedDomain
        )
      );
      refund = r.ok ? pickPreviewRefund(r.body) : null;
    } catch {
      refund = null;
    }
    setEndTarget((cur) => (cur && cur.row === target ? { row: target, refund } : cur));
  }, [endTarget?.row, lang, lockedDomain]);

  /** 여러 개 한 번에 — (회원·매장 광고 종료·삭제면 사유 고르기) → 확인창(개수·돈 합계·사유) → 묶음 API */
  const runBulk = useCallback(
    async (action: AdsConsoleBulkAction, fault: AdminAdDeleteFault | null) => {
      const { ok: eligible, skipped } = adsConsoleBulkSplit(selectedRows, action);
      if (eligible.length === 0) {
        setResult({ ok: false, code: "none_eligible", message: t(k("ads_v4_a_bulk_none_eligible")) });
        return;
      }
      if (eligible.length > ADS_CONSOLE_BULK_MAX) {
        setResult({ ok: false, code: "too_many", message: t(k("ads_v4_a_bulk_too_many"), { n: ADS_CONSOLE_BULK_MAX }) });
        return;
      }
      const denied = eligible.find((r) => !writeGuard.allowed(r.kind, action, fault));
      if (denied) {
        setResult({ ok: false, code: "forbidden", message: writeGuard.reason(denied.kind, action, fault) ?? t("admin_access_no_permission_for_action") });
        return;
      }
      const needsFault = eligible.some((r) => adsConsoleBulkNeedsFault(r, action));
      if (needsFault && !fault) {
        setBulkFault({ action, fault: null });
        return;
      }
      const label = t(adsConsoleActionKey(action));
      const money = adsConsoleBulkMoneyTotal(eligible);
      const moneyParts = [
        money.point > 0 ? formatAdsConsoleMoney("point", money.point, lang) : null,
        money.cashMinor > 0 ? formatAdsConsoleMoney("cash", money.cashMinor, lang) : null,
      ].filter(Boolean);
      const lines = [
        t(k("ads_v4_a_bulk_count_line"), { n: eligible.length, action: label }),
        skipped.length ? t(k("ads_v4_a_bulk_skipped_line"), { n: skipped.length }) : null,
        moneyParts.length ? t(k("ads_v4_a_bulk_money_line"), { amount: moneyParts.join(" · ") }) : t(k("ads_v4_a_bulk_money_none")),
        needsFault && fault ? t(k(`ads_v4_a_bulk_refund_${fault}`)) : null,
      ].filter(Boolean);
      const confirmed = await confirmAdminAction({
        ko,
        action: BULK_CONFIRM[action],
        destructive: action !== "pause",
        title: t(k("ads_v4_a_bulk_title"), { n: eligible.length, action: label }),
        description: lines.join("\n"),
        confirmLabel: label,
        reasonPlaceholder: t(k("ads_console_dialog_reason_placeholder")),
      });
      if (!confirmed.ok) return;
      setBusy(true);
      try {
        const r = await postJson(
          ADS_CONSOLE_BULK_URL,
          withAdsConsoleActionScope(adsConsoleBulkBody(action, eligible, { reason: confirmed.reason ?? "", fault, lang }), lockedDomain)
        );
        if (!r.ok) setResult(failMessage(r.status, r.body));
        else {
          const done = Number(r.body.done) || 0;
          const failed = Number(r.body.failed) || 0;
          setBulkFault(null);
          setResult(
            failed > 0
              ? { ok: false, code: "bulk_partial", message: t(k("ads_v4_a_bulk_partial"), { done, failed }) }
              : { ok: true, message: t(k("ads_v4_a_bulk_done"), { n: done }) }
          );
        }
        await load();
      } catch {
        setResult({ ok: false, code: "network_error" });
      } finally {
        setBusy(false);
      }
    },
    [selectedRows, t, writeGuard, lang, ko, load, failMessage, lockedDomain, setResult]
  );

  const allOnPageSelected = rows.length > 0 && rows.every((r) => selected.has(rowKey(r)));
  const toggleAll = () => setSelected(allOnPageSelected ? new Set() : new Set(rows.map(rowKey)));
  const toggleOne = (key: string) =>
    setSelected((cur) => {
      const next = new Set(cur);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const reasonLine = (b: AdsConsoleButton | null) =>
    b && !b.enabled && b.reasonKey ? (
      <p className="mt-1 text-[12px] text-sam-muted" data-ads-console-row-disabled-reason={b.action}>
        {t(k(b.reasonKey))}
      </p>
    ) : null;

  return (
    <div className={ADS_CONSOLE_PAGE_CLASS} data-ads-console-list="1">
      <div className="flex flex-wrap items-start justify-between gap-3">
        {/* 범위판 제목·설명 = 정보 공유 메뉴 이름 「광고 목록」 (설계 v2 §5-5 · 운영 확인 12-02: 「전체 광고」로 나오던 결함) */}
        {lockedDomain ? (
          <AdminPageHeader titleKey={LOCKED_LIST_TITLE_KEY[lockedDomain]} descriptionKey={LOCKED_LIST_DESC_KEY[lockedDomain]} />
        ) : (
          <AdminPageHeader titleKey="ads_console_menu_all" descriptionKey="ads_console_list_desc" />
        )}
        <AdminActionLink href={lockedDomain ? adsConsoleLockedNewHref(lockedDomain) : "/admin/advertising/new"} variant="primary">
          {t(k("ads_console_c2_new_title"))}
        </AdminActionLink>
      </div>

      {lockedDomain ? <AdsConsoleDomainLockNote domain={lockedDomain} /> : null}

      <AdsConsoleFilterPanel>
        {(lockedDomain ? FILTERS.filter((f) => f.param !== "domain") : FILTERS).map((f) => {
          const current = sp.get(f.param);
          const values =
            lockedDomain && f.param === "group"
              ? (f.values as readonly string[]).filter((g) => ADS_CONSOLE_LOCKED_DOMAIN_GROUPS[lockedDomain].includes(g))
              : (f.values as readonly string[]);
          return (
            <AdsConsoleFilterRow
              key={f.param}
              labelKey={k(f.labelKey)}
              value={current && values.includes(current) ? current : null}
              options={values}
              optionKey={f.key as (x: string) => MessageKey}
              onChange={(v) => setParams(f.param === "statusGroup" ? { statusGroup: v, status: null } : { [f.param]: v })}
            />
          );
        })}
        <AdsConsoleFilterField labelKey={k("ads_v4_a_filter_search")}>
          <form
            className="flex min-w-0 flex-1 flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              setParams({ q: qDraft.trim() || null });
            }}
          >
            <input
              value={qDraft}
              onChange={(e) => setQDraft(e.target.value)}
              placeholder={t(k("ads_console_filter_q_placeholder"))}
              className="h-10 min-w-0 flex-1 rounded-ui-rect border border-sam-border bg-sam-surface px-3 text-[14px] text-sam-fg"
            />
            <AdminActionButton type="submit">{t(k("ads_console_filter_apply"))}</AdminActionButton>
            <AdminChipButton
              selected={sp.get("endingSoon") === "1"}
              onClick={() => setParams({ endingSoon: sp.get("endingSoon") === "1" ? null : "1" })}
            >
              {t(k("ads_console_filter_ending_soon"))}
            </AdminChipButton>
            {legacyStatus && isAdsConsoleStatus(legacyStatus) ? (
              <AdminChipButton selected onClick={() => setParams({ status: null })}>
                {t(adsConsoleStatusKey(legacyStatus))} ✕
              </AdminChipButton>
            ) : null}
            <AdminActionButton variant="ghost" onClick={() => router.replace(pathname)}>
              {t(k("ads_console_filter_reset"))}
            </AdminActionButton>
          </form>
        </AdsConsoleFilterField>
      </AdsConsoleFilterPanel>
      {deleteFlow.panel}

      {endTarget ? (
        <AdsConsoleActionPanel
          action="end"
          row={endTarget.row}
          pending={busy}
          previewRefund={endTarget.refund}
          onPreview={() => void previewEnd()}
          onCancel={() => setEndTarget(null)}
          onNext={(choice: AdsConsoleChoice, summary: string) =>
            void runRowAction(endTarget.row, "end", { endReason: choice.endReason, summary })
          }
        />
      ) : null}

      {bulkFault ? (
        <div className="space-y-3 rounded-ui-rect border border-sam-border bg-sam-surface p-3" data-ads-console-bulk-fault={bulkFault.action}>
          <div className="text-[14px] font-semibold text-sam-fg">{t(k("ads_v4_a_bulk_fault_title"))}</div>
          <div className="flex flex-wrap gap-2">
            {(["operator", "advertiser"] as const).map((f) => (
              <AdminChipButton key={f} selected={bulkFault.fault === f} onClick={() => setBulkFault({ ...bulkFault, fault: f })}>
                {t(k(`ads_console_end_reason_${f}`))}
              </AdminChipButton>
            ))}
          </div>
          {bulkFault.fault ? <p className="text-[13px] text-sam-fg">{t(k(`ads_v4_a_bulk_refund_${bulkFault.fault}`))}</p> : null}
          <div className="flex flex-wrap gap-2">
            <AdminActionButton
              size="sm"
              variant="secondary"
              disabled={!bulkFault.fault || busy}
              onClick={() => {
                if (bulkFault.fault) void runBulk(bulkFault.action, bulkFault.fault);
              }}
            >
              {t(k("ads_v4_a_bulk_next"))}
            </AdminActionButton>
            <AdminActionButton size="sm" variant="secondary" disabled={busy} onClick={() => setBulkFault(null)}>
              {t(k("ads_console_c2_btn_cancel"))}
            </AdminActionButton>
          </div>
        </div>
      ) : null}

      {data?.truncated ? <p className="text-[13px] text-sam-warning">{t(k("ads_console_truncated"))}</p> : null}
      {data?.homeBannersFailed ? <p className="text-[13px] text-sam-warning">{t(k("ads_console_home_failed"))}</p> : null}
      {loading && !data ? <AdminLoadingState ko={ko} /> : null}
      {error ? <AdminErrorState ko={ko} code={error.code} httpStatus={error.status} onRetry={() => void load()} /> : null}

      {data && !error ? (
        rows.length === 0 ? (
          <AdminEmptyState ko={ko} message={t(k("ads_console_empty"))} />
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2" data-ads-console-bulk-bar="1">
              <label className="flex items-center gap-2 text-[13px] text-sam-fg">
                <input
                  type="checkbox"
                  checked={allOnPageSelected}
                  onChange={toggleAll}
                  aria-label={t(k("ads_v4_a_select_page"))}
                  className="h-4 w-4 rounded-ui-rect"
                />
                {t(k("ads_v4_a_bulk_selected"), { n: selectedRows.length })}
              </label>
              {(["pause", "end", "delete"] as const).map((a) => (
                <AdminActionButton
                  key={a}
                  size="sm"
                  variant="secondary"
                  className={a === "pause" ? "" : "text-sam-danger"}
                  disabled={selectedRows.length === 0 || busy}
                  data-ads-console-bulk-action={a}
                  onClick={() => void runBulk(a, null)}
                >
                  {t(adsConsoleActionKey(a))}
                </AdminActionButton>
              ))}
            </div>
            <AdminManagementTableViewport>
              <table className="w-full min-w-[1120px] text-[13px]" data-ads-console-table="1">
                <thead>
                  <tr className="border-b border-sam-border text-left text-sam-muted">
                    <th className="w-8 px-3 py-2 font-medium" aria-label={t(k("ads_v4_a_select_page"))} />
                    <th className="px-3 py-2 font-medium">{t(k("ads_v4_a_col_image"))}</th>
                    <th className="px-3 py-2 font-medium">{t(k("ads_console_col_ad"))}</th>
                    <th className="px-3 py-2 font-medium">{t(k("ads_v4_a_col_placement"))}</th>
                    <th className="px-3 py-2 font-medium">{t(k("ads_console_col_advertiser"))}</th>
                    <th className="px-3 py-2 font-medium">{t(k("ads_console_col_period"))}</th>
                    <th className="px-3 py-2 font-medium">{t(k("ads_console_col_pay"))}</th>
                    <th className="px-3 py-2 font-medium">{t(k("ads_console_col_status"))}</th>
                    <th className="px-3 py-2 font-medium">{t(k("ads_v4_a_col_stats"))}</th>
                    <th className="px-3 py-2 text-right font-medium">{t(k("ads_console_col_actions"))}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const key = rowKey(r);
                    const period = formatAdsConsolePeriod(r.startAt, r.endAt);
                    const daysLeft = adsConsoleDaysLeft(r, nowMs);
                    const location = adsConsoleLocationLabel(r, ko);
                    const money = formatAdsConsoleMoney(r.currency, r.payAmount, lang);
                    const href = adsConsoleScopedHref(adsConsoleDetailHref(r.kind, r.id), lockedDomain);
                    const { edit, toggle, menu } = adsConsoleListRowButtons(r);
                    const advertiser = adsConsoleAdvertiserNameKey(r);
                    const menuOpen = openMenu === key;
                    return (
                      <tr key={key} className="border-b border-sam-border-soft align-top" data-ads-console-row={r.kind}>
                        <td className="px-3 py-2">
                          <input
                            type="checkbox"
                            checked={selected.has(key)}
                            onChange={() => toggleOne(key)}
                            aria-label={t(k("ads_v4_a_select_row"))}
                            className="h-4 w-4 rounded-ui-rect"
                            data-ads-console-select={key}
                          />
                        </td>
                        <td className="px-3 py-2">
                          {r.imageUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element -- 운영 소재 주소(여러 저장소) 그대로 작은 그림
                            <img
                              src={r.imageUrl}
                              alt=""
                              loading="lazy"
                              className="h-10 w-16 rounded-ui-rect border border-sam-border object-cover"
                              data-ads-console-thumb="1"
                            />
                          ) : (
                            <div className="h-10 w-16 rounded-ui-rect border border-dashed border-sam-border bg-sam-app" />
                          )}
                        </td>
                        <td className="max-w-[220px] px-3 py-2 font-medium text-sam-fg">
                          <Link href={href} className="block truncate hover:underline">
                            {r.title || t(k("ads_console_unnamed_ad"))}
                          </Link>
                        </td>
                        <td className="px-3 py-2">
                          {t(adsConsoleDomainKey(r.domain))} · {t(adsConsoleGroupKey(r.group))}
                          {location ? <span className="block text-[12px] text-sam-muted">{location}</span> : null}
                        </td>
                        <td className="px-3 py-2">
                          <span className="block">{t(adsConsoleClassKey(r.advertiserClass))}</span>
                          {"name" in advertiser ? (
                            <span className="block text-[12px] text-sam-muted">{advertiser.name}</span>
                          ) : r.advertiserClass !== "operator" ? (
                            <span className="block text-[12px] text-sam-muted">{t(advertiser.key)}</span>
                          ) : null}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2">
                          {period.start ?? "—"} ~ {period.end ?? t(k("ads_console_period_open"))}
                          {daysLeft != null ? (
                            <span className="block text-[12px] text-sam-muted" data-ads-console-days-left={daysLeft}>
                              {daysLeft === 0 ? t(k("ads_v4_a_days_left_today")) : t(k("ads_v4_a_days_left"), { n: daysLeft })}
                            </span>
                          ) : null}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2">
                          {r.currency === "free" ? t(k("ads_console_currency_free")) : (money ?? "—")}
                        </td>
                        <td className="px-3 py-2">
                          <AdminToneBadge tone={adsConsoleStatusTone(r.status)}>
                            {r.status === "ended" && r.expired ? t(k("ads_console_status_ended_expired")) : t(adsConsoleStatusKey(r.status))}
                          </AdminToneBadge>
                          {r.endedReason === "event_inline_not_served" ? (
                            <p className="mt-1 text-[12px] text-sam-muted" data-ads-console-not-served="1">
                              {t(k("ads_console_reason_event_inline_not_served"))}
                            </p>
                          ) : null}
                          {(() => {
                            const note = adsConsoleIntroLocaleNoteKey(r);
                            return note ? (
                              <p className="mt-1 text-[12px] text-sam-warning" data-ads-console-intro-locale={r.introLocale ?? ""}>
                                {t(note)}
                              </p>
                            ) : null;
                          })()}
                          {r.servingBlock ? (
                            <p className="mt-1 text-[12px] text-sam-warning" data-ads-console-serving-block={r.servingBlock}>
                              {t(k(`ads_console_serving_block_${r.servingBlock}`))}
                            </p>
                          ) : null}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2">
                          {r.impressions != null ? formatAdminNumber(r.impressions) : "—"} · {r.clicks != null ? formatAdminNumber(r.clicks) : "—"}
                        </td>
                        <td className="relative px-3 py-2 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {edit ? (
                              edit.enabled && edit.href ? (
                                <AdminActionLink href={adsConsoleScopedHref(edit.href, lockedDomain)} size="sm" variant="secondary" data-ads-console-row-action="edit">
                                  {actionLabel(edit)}
                                </AdminActionLink>
                              ) : (
                                <AdminActionButton size="sm" variant="secondary" disabled data-ads-console-row-action="edit">
                                  {actionLabel(edit)}
                                </AdminActionButton>
                              )
                            ) : null}
                            {toggle ? (
                              <AdminGuardedButton
                                guardPath={adsConsoleWriteGuardPath(r.kind)}
                                size="sm"
                                variant="secondary"
                                disabled={!toggle.enabled || busy}
                                data-ads-console-row-action={toggle.action}
                                onClick={() => void runRowAction(r, toggle.action === "resume" ? "resume" : "pause")}
                              >
                                {actionLabel(toggle)}
                              </AdminGuardedButton>
                            ) : null}
                            {menu.length ? (
                              <AdminActionButton
                                size="sm"
                                variant="quiet"
                                aria-label={t(k("ads_v4_a_more"))}
                                aria-expanded={menuOpen}
                                data-ads-console-row-more={key}
                                onClick={() => setOpenMenu(menuOpen ? null : key)}
                              >
                                ⋯
                              </AdminActionButton>
                            ) : null}
                          </div>
                          {reasonLine(edit && !edit.enabled ? edit : toggle && !toggle.enabled ? toggle : null)}
                          {menuOpen ? (
                            <div
                              className="absolute right-3 z-10 mt-1 w-56 space-y-1 rounded-ui-rect border border-sam-border bg-sam-surface p-2 text-left"
                              data-ads-console-row-menu={key}
                            >
                              {menu.map((b) => (
                                <div key={b.action}>
                                  {b.mode === "link" && b.enabled && b.href ? (
                                    <AdminActionLink
                                      href={adsConsoleScopedHref(b.href, lockedDomain)}
                                      size="sm"
                                      variant="quiet"
                                      className="w-full justify-start"
                                      data-ads-console-menu-action={b.action}
                                    >
                                      {actionLabel(b)}
                                    </AdminActionLink>
                                  ) : (
                                    <AdminGuardedButton
                                      guardPath={adsConsoleWriteGuardPath(r.kind)}
                                      size="sm"
                                      variant="secondary"
                                      className={`w-full justify-start ${b.tone === "danger" ? "text-sam-danger" : ""}`}
                                      disabled={!b.enabled || busy || deleteFlow.pendingKey != null}
                                      data-ads-console-menu-action={b.action}
                                      onClick={() => {
                                        setOpenMenu(null);
                                        if (!writeGuard.allowed(r.kind, b.action)) return;
                                        if (b.action === "end") void startEnd(r);
                                        else if (b.action === "delete") void deleteFlow.startDelete(r);
                                        else if (b.action === "undelete") void deleteFlow.startUndelete(r);
                                      }}
                                    >
                                      {actionLabel(b)}
                                    </AdminGuardedButton>
                                  )}
                                  {reasonLine(b)}
                                </div>
                              ))}
                            </div>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </AdminManagementTableViewport>
          </>
        )
      ) : null}

      {data && (data.total ?? 0) > 0 ? (
        <AdminPagination
          ko={ko}
          page={page}
          size={size}
          total={data.total ?? 0}
          onPageChange={(p) => setParams({ page: String(p) })}
          onSizeChange={(sz) => setParams({ size: String(sz), page: null })}
        />
      ) : null}
    </div>
  );
}
