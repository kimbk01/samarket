"use client";

/**
 * 광고·배너 › 승인 대기 (설계 plan.html v3 §4 · §5-1 「승인 대기」 줄 · 시안 8-3).
 * 승인이 필요한 광고 전부를 한 목록에: 피드 배너 회원 신청 · DIPICK 배너·매장 홍보 · 매장 팝업 · 검토 요청된 팝업/당겨서 새로고침.
 * 버튼·흐린 이유 = 판정 표(광고 상세와 같은 `action-matrix.ts`) · 돈 = `money-preview.ts`(상세와 같은 함수).
 * 거름 = 주소 `?group=`·`?domain=`·`?class=`(회원 광고/매장 광고/운영 광고 — 광고 현황 「승인 대기」 칸이 고른 구분을 넘긴다).
 * 읽기 = `GET /api/admin/ads-console/approvals` (광고 현황 「승인 대기」 숫자와 같은 판정) · 조치 = `POST /api/admin/ads-console/action`.
 */
import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminActionButton, AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { AdminGuardedButton } from "@/components/admin/ui/AdminGuardedButton";
import { adsConsoleIsBusinessKind, adsConsoleWriteGuardPath } from "@/components/admin/ads-console/use-ads-console-write-guard";
import { AdminToneBadge } from "@/components/admin/ui/AdminToneBadge";
import { useAdminToast } from "@/components/admin/ui/AdminToastHost";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import {
  AdminEmptyState,
  AdminErrorState,
  AdminLoadingState,
  AdminResultBanner,
} from "@/components/admin/ui/AdminStateViews";
import { useAdminWriteGuard } from "@/components/admin/access/use-admin-route-access";
import { ADMIN_MONEY_ACTION_ROUTE } from "@/lib/admin/access/admin-money-action-list";
import { adsConsoleActionMovesMoney } from "@/components/admin/ads-console/use-ads-console-write-guard";
import { emitAdminQueueChanged } from "@/lib/admin/admin-queue-events";
import type { MessageKey } from "@/lib/i18n/messages";
import {
  approvalActionBody,
  approvalReasonRequired,
  filterApprovalRows,
  parseApprovalFilterParams,
  type ApprovalAction,
  type ApprovalRow,
} from "@/lib/admin/ads-console/c2/approval-rows";
import { approvalMoneyLine } from "@/lib/admin/ads-console/money-preview";
import { adsConsoleRequestChangesIsReject } from "@/lib/admin/ads-console/action-matrix";
import {
  adsConsoleActionKey,
  adsConsoleAdvertiserNameKey,
  adsConsoleClassKey,
  adsConsoleCurrencyKey,
  adsConsoleDomainKey,
  adsConsoleGroupKey,
  adsConsoleLocationLabel,
  adsConsoleStatusKey,
  adsConsoleStatusTone,
  formatAdsConsoleMoney,
  formatAdsConsolePeriod,
  adsConsoleApproveHoldKeptMessageKey,
} from "@/lib/admin/ads-console/display";
import { parseAdsConsoleDomainParam } from "@/lib/admin/ads-console/kinds";
import {
  ADS_CONSOLE_ADVERTISER_CLASSES,
  ADS_CONSOLE_DOMAINS,
  ADS_CONSOLE_KIND_GROUPS,
  type AdsConsoleKindGroup,
} from "@/lib/admin/ads-console/types";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import {
  ADS_CONSOLE_PAGE_CLASS,
  AdsConsoleFilterPanel,
  AdsConsoleFilterRow,
  useAdsConsoleUrlParams,
} from "@/components/admin/ads-console/AdsConsoleFilters";
import { AdsConsoleDomainLockNote } from "@/components/admin/ads-console/AdsConsoleDomainLockNote";
import { adsConsoleScopedHref, type AdsConsoleLockedDomain, ADS_CONSOLE_LOCKED_DOMAIN_GROUPS } from "@/lib/admin/ads-console/domain-lock";
import {
  ADS_CONSOLE_OUT_OF_SCOPE_ERROR,
  ADS_CONSOLE_OUT_OF_SCOPE_MESSAGE_KEY,
  isAdsConsoleOutOfScopeError,
  withAdsConsoleActionScope,
} from "@/lib/admin/ads-console/action-scope";

/** 승인을 받는 종류 이름만 거름 칩으로 (그 밖 종류는 승인 대기가 없다) */
const APPROVAL_GROUPS: readonly AdsConsoleKindGroup[] = ADS_CONSOLE_KIND_GROUPS.filter((g) =>
  ["feed_banner", "dipick_banner", "dipick_sponsored", "popup", "ptr"].includes(g)
);

const DIALOG_TITLE: Record<ApprovalAction, MessageKey> = {
  approve: "ads_console_c2_confirm_approve",
  reject: "ads_console_c2_confirm_reject",
  request_changes: "ads_console_c2_confirm_request_changes",
};

/**
 * `lockedDomain` = 범위판(`/admin/community/ads/approvals`) — 도메인 거름을 고정값으로 두고 도메인 거름 줄을 숨긴다(주소 `?domain=` 무시).
 * 없으면 공통 화면 동작 그대로.
 */
export function AdsConsoleApprovalsView({ lockedDomain }: { lockedDomain?: AdsConsoleLockedDomain } = {}) {
  const { t, language } = useI18n();
  const toast = useAdminToast();
  const ko = language !== "en";
  const lang = ko ? "ko" : "en";
  const { sp, setParams } = useAdsConsoleUrlParams();
  /** `?kind=` = 옛 주소(`/admin/advertising/applications?kind=`)가 넘겨 준 종류 */
  // 쉼표 kind 목록은 매번 새 배열이라 주소 문자열 기준으로 한 번만 만든다 (아래 useMemo 의존성 고정)
  const groupParam = sp.get("group");
  const kindParam = sp.get("kind");
  const classParam = sp.get("class");
  // 범위판 밖 종류(주소 `group=`)는 무시 — 선택 칩과 목록을 맞춘다
  const lockedGroupParam =
    lockedDomain && groupParam && !ADS_CONSOLE_LOCKED_DOMAIN_GROUPS[lockedDomain].includes(groupParam) ? null : groupParam;
  const { group, kind, advertiserClass } = useMemo(
    () =>
      parseApprovalFilterParams((key) =>
        key === "group" ? lockedGroupParam : key === "kind" ? kindParam : key === "class" ? classParam : null
      ),
    [lockedGroupParam, kindParam, classParam]
  );
  const domain = lockedDomain ?? parseAdsConsoleDomainParam(sp.get("domain"));
  const [items, setItems] = useState<ApprovalRow[] | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState<{ code: string | null; httpStatus?: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: true; message: string } | { ok: false; code: string; message?: string } | null>(null);
  /** 쓰기 권한 = 광고 상세와 같은 키 (배달 광고·매장 팝업은 business 키를 처리기가 판정) */
  const adsGuard = useAdminWriteGuard("/admin/advertising/ads");
  /** 재감사 v2 §4-1: 배달 광고 반려 = 충전금 환불(돈 처리) → 재무 키 (서버 돈 가드와 같은 판정) */
  const moneyGuard = useAdminWriteGuard(ADMIN_MONEY_ACTION_ROUTE);

  /** 다시 읽기가 겹치면 앞 요청을 끊고, 늦게 온 옛 응답이 새 결과를 덮지 않게 한다 (전체 광고 목록과 같은 방식) */
  const inflightRef = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    inflightRef.current?.abort();
    const ctrl = new AbortController();
    inflightRef.current = ctrl;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/ads-console/approvals?lang=${lang}`, {
        credentials: "include",
        cache: "no-store",
        signal: ctrl.signal,
      });
      const j = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        rows?: ApprovalRow[];
        truncated?: boolean;
      };
      if (ctrl.signal.aborted) return;
      if (!res.ok || j.ok === false) {
        setError({ code: j.error ?? null, httpStatus: res.status });
        setItems(null);
        setTruncated(false);
        return;
      }
      setItems(j.rows ?? []);
      setTruncated(j.truncated === true);
    } catch {
      if (ctrl.signal.aborted) return;
      setError({ code: "network_error" });
    } finally {
      if (inflightRef.current === ctrl) {
        inflightRef.current = null;
        setLoading(false);
      }
    }
  }, [lang]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => () => inflightRef.current?.abort(), []);

  const rows = useMemo(
    () => filterApprovalRows(items ?? [], { group, domain, kind, advertiserClass }),
    [items, group, domain, kind, advertiserClass]
  );

  /** 확인 엔진 하나(`confirmAdminAction`) — 다른 어드민 화면과 같은 확인 단계·사유 규칙 · 누르기 전 돈 움직임 */
  const ask = async (row: ApprovalRow, action: ApprovalAction) => {
    if (busy) return;
    if (!adsConsoleIsBusinessKind(row.kind) && !adsGuard.allowed) return;
    if (adsConsoleActionMovesMoney(row.kind, action) && !moneyGuard.allowed) return;
    const confirmed = await confirmAdminAction({
      ko,
      action: action === "approve" ? "approve" : "reject",
      destructive: action === "reject",
      title: t(DIALOG_TITLE[action]),
      description: approvalMoneyLine(row.money, action, t, lang, {
        requestChangesAsReject: adsConsoleRequestChangesIsReject(row.kind),
      }),
      confirmLabel: t(adsConsoleActionKey(action)),
      reasonPlaceholder:
        action === "request_changes" ? t("ads_console_c2_reason_request_changes") : t("ads_console_c2_reason_reject"),
    });
    if (!confirmed.ok) return;
    const reason = (confirmed.reason ?? "").trim();
    if (approvalReasonRequired(action) && !reason) {
      setResult({ ok: false, code: "reason_required" });
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/admin/ads-console/action", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        // 범위판 = 서버가 원장 행 도메인을 다시 확인 (정보 공유 5단계 D1 · 범위 밖 403 out_of_scope)
        body: JSON.stringify(withAdsConsoleActionScope(approvalActionBody(row, action, reason), lockedDomain)),
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; holdKept?: boolean };
      const holdKeptKey = adsConsoleApproveHoldKeptMessageKey(j);
      if (holdKeptKey) {
        // 자리가 차서 승인 안 됨 — 신청은 승인 대기 · 보류 포인트 그대로 (마무리 R1, FB-P09). 닫을 때까지 남는 공용 토스트
        setResult(null);
        toast.error(t(holdKeptKey));
        await load();
      } else if (!res.ok || j.ok === false) {
        setResult(
          isAdsConsoleOutOfScopeError(j)
            ? { ok: false, code: ADS_CONSOLE_OUT_OF_SCOPE_ERROR, message: t(ADS_CONSOLE_OUT_OF_SCOPE_MESSAGE_KEY) }
            : { ok: false, code: j.error ?? (res.status === 404 ? "not_found" : "action_failed") }
        );
        if (res.status === 409) await load();
      } else {
        setResult({ ok: true, message: t("ads_console_result_done") });
        emitAdminQueueChanged();
        await load();
      }
    } catch {
      setResult({ ok: false, code: "network_error" });
    } finally {
      setBusy(false);
    }
  };

  const advertiserText = (row: ApprovalRow) => {
    const n = adsConsoleAdvertiserNameKey(row);
    return "name" in n ? n.name : t(n.key);
  };

  return (
    <div className={ADS_CONSOLE_PAGE_CLASS} data-ads-console-approvals="1">
      <AdminPageHeader titleKey="ads_console_c2_approvals_title" descriptionKey="ads_console_c2_approvals_desc" />
      {lockedDomain ? <AdsConsoleDomainLockNote domain={lockedDomain} /> : null}
      <AdsConsoleFilterPanel>
        <AdsConsoleFilterRow
          labelKey="ads_console_filter_kind"
          value={group}
          options={lockedDomain ? APPROVAL_GROUPS.filter((g) => ADS_CONSOLE_LOCKED_DOMAIN_GROUPS[lockedDomain].includes(g)) : APPROVAL_GROUPS}
          optionKey={adsConsoleGroupKey}
          onChange={(v) => setParams({ group: v })}
        />
        {lockedDomain ? null : (
          <AdsConsoleFilterRow
            labelKey="ads_console_filter_domain"
            value={domain}
            options={ADS_CONSOLE_DOMAINS}
            optionKey={adsConsoleDomainKey}
            onChange={(v) => setParams({ domain: v })}
          />
        )}
        <AdsConsoleFilterRow
          labelKey="ads_console_filter_advertiser"
          value={advertiserClass}
          options={ADS_CONSOLE_ADVERTISER_CLASSES}
          optionKey={adsConsoleClassKey}
          onChange={(v) => setParams({ class: v })}
        />
      </AdsConsoleFilterPanel>
      {truncated ? (
        <p className="text-[13px] text-sam-warning" data-ads-console-approvals-truncated="1">
          {t("ads_console_truncated")}
        </p>
      ) : null}
      <AdminResultBanner ko={ko} result={result} onClose={() => setResult(null)} />
      {loading && !items ? (
        <AdminLoadingState ko={ko} />
      ) : error ? (
        <AdminErrorState ko={ko} code={error.code} httpStatus={error.httpStatus} onRetry={() => void load()} />
      ) : rows.length === 0 ? (
        <AdminEmptyState ko={ko} message={t("ads_console_c2_approvals_empty")} />
      ) : (
        <AdminManagementTableViewport>
          <table className="w-full min-w-[72rem] border-collapse text-left text-[13px]" data-ads-console-approvals-table="1">
            <thead className="bg-sam-app text-[12px] text-sam-muted">
              <tr>
                <th className="px-3 py-2 font-semibold">{t("ads_console_col_class")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_console_col_advertiser")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_console_col_ad")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_console_col_kind_location")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_console_col_period")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_console_c2_col_requested_at")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_console_c2_col_money")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_console_col_status")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_console_c2_col_actions")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const period = formatAdsConsolePeriod(row.startAt, row.endAt);
                const location = adsConsoleLocationLabel(row, ko);
                const money = formatAdsConsoleMoney(row.currency, row.payAmount, lang);
                const disabled = row.buttons.filter((b) => !b.enabled && b.reasonKey);
                const detailHref = adsConsoleScopedHref(row.detailHref, lockedDomain);
                return (
                  <tr key={`${row.kind}:${row.id}`} className="border-t border-sam-border align-top" data-ads-console-approval-row={row.kind}>
                    <td className="px-3 py-2">{t(adsConsoleClassKey(row.advertiserClass))}</td>
                    <td className="px-3 py-2 text-sam-fg">{advertiserText(row)}</td>
                    <td className="max-w-[240px] px-3 py-2">
                      <Link href={detailHref} className="font-semibold text-sam-fg underline">
                        {row.title || t("ads_console_unnamed_ad")}
                      </Link>
                    </td>
                    <td className="px-3 py-2">
                      {t(adsConsoleGroupKey(row.group))} · {location ?? t(adsConsoleDomainKey(row.domain))}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-[12px] text-sam-muted">
                      {period.start || period.end
                        ? `${period.start ?? "—"} ~ ${period.end ?? t("ads_console_period_open")}`
                        : t("ads_console_c2_period_from_approval")}
                    </td>
                    <td className="px-3 py-2 text-[12px] text-sam-muted">{formatAdminManilaDateTime(row.at)}</td>
                    <td className="px-3 py-2 text-[12px]" data-ads-console-approval-money="1">
                      <p className="font-semibold text-sam-fg">{money ?? t(adsConsoleCurrencyKey(row.currency))}</p>
                      <p className="text-sam-muted">{approvalMoneyLine(row.money, "approve", t, lang)}</p>
                      <p className="text-sam-muted">{approvalMoneyLine(row.money, "reject", t, lang)}</p>
                    </td>
                    <td className="px-3 py-2">
                      <AdminToneBadge tone={adsConsoleStatusTone(row.status)}>{t(adsConsoleStatusKey(row.status))}</AdminToneBadge>
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap gap-1">
                        {row.buttons.map((b) => (
                          <AdminGuardedButton
                            guardPath={adsConsoleWriteGuardPath(row.kind)}
                            key={b.action}
                            size="sm"
                            variant={b.tone === "danger" ? "danger" : b.tone === "primary" ? "primary" : "secondary"}
                            disabled={busy || !b.enabled}
                            title={b.reasonKey ? t(b.reasonKey as MessageKey) : undefined}
                            onClick={() => {
                              if (b.enabled) void ask(row, b.action as ApprovalAction);
                            }}
                            data-ads-console-approval-action={b.action}
                          >
                            {t(adsConsoleActionKey(b.action))}
                          </AdminGuardedButton>
                        ))}
                        <AdminActionLink href={detailHref} size="sm" variant="ghost">
                          {t("ads_console_detail")}
                        </AdminActionLink>
                      </div>
                      {disabled.length ? (
                        <ul className="mt-1 space-y-0.5 text-[12px] text-sam-muted" data-ads-console-disabled-reasons="1">
                          {disabled.map((b) => (
                            <li key={b.action}>
                              {t(adsConsoleActionKey(b.action))} — {t(b.reasonKey as MessageKey)}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </AdminManagementTableViewport>
      )}
    </div>
  );
}
