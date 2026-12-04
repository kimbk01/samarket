"use client";

/**
 * 광고 상세 (설계 plan.html v3 §5 · 시안 8-3) — 모든 광고 같은 화면·같은 버튼.
 * 칸 순서: 광고주(구분·이름·결제 단위) → 나오는 곳 → 그림(기기별 미리보기) → 연결 → 기간 → 결제·환불 → 노출 수·누름 수 → 신고 → 이력.
 * 버튼 = 판정 표(`lib/admin/ads-console/action-matrix.ts`)가 DB 상태 값으로 정한 목록 · 흐린 버튼은 이유를 함께 보인다.
 */
import Link from "next/link";
import { adsConsoleIntroLocaleNoteKey } from "@/lib/admin/ads-console/intro-locale-note";
import { useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminCard } from "@/components/admin/AdminCard";
import { DeliveryAdOperationsPanel } from "@/components/stores/advertising/DeliveryAdOperationsPanel";
import {
  AdminActionButton,
  AdminActionLink,
} from "@/components/admin/ui/AdminActionButton";
import { AdminGuardedButton } from "@/components/admin/ui/AdminGuardedButton";
import {
  AdminEmptyState,
  AdminErrorState,
  AdminLoadingState,
  AdminResultBanner,
} from "@/components/admin/ui/AdminStateViews";
import { AdminToneBadge } from "@/components/admin/ui/AdminToneBadge";
import { useAdminToast } from "@/components/admin/ui/AdminToastHost";
import type { MessageKey } from "@/lib/i18n/messages";
import type {
  AdsConsoleApiAction,
  AdsConsoleButton,
  AdsConsoleKind,
  AdsConsoleRow,
} from "@/lib/admin/ads-console/types";
import {
  adsConsoleActionKey,
  adsConsoleAdvertiserNameKey,
  adsConsoleClassKey,
  adsConsoleCurrencyKey,
  adsConsoleDomainKey,
  adsConsoleGroupKey,
  adsConsoleLocationLabel,
  adsConsolePayStatusKey,
  adsConsoleStatusKey,
  adsConsoleStatusTone,
  formatAdsConsoleMoney,
  formatAdsConsolePeriod,
  adsConsoleHistoryActionKey,
  adsConsoleActionFailureOf,
  adsConsoleCreativeFrames,
  adsConsoleDestinationIsImageOnly,
  adsConsoleApproveHoldKeptMessageKey,
} from "@/lib/admin/ads-console/display";
import {
  approvalMoneyLine,
  approvalMoneyPreview,
} from "@/lib/admin/ads-console/money-preview";
import { adsConsoleRequestChangesIsReject } from "@/lib/admin/ads-console/action-matrix";
import { FEED_AD_EXTEND_MAX_DAYS_DEFAULT } from "@/lib/admin/ads-console/extend-limits";
import { ADS_CONSOLE_PAGE_CLASS } from "@/components/admin/ads-console/AdsConsoleFilters";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { formatAdminNumber } from "@/lib/admin/ui-standard/admin-format";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adsConsoleWriteGuardPath, useAdsConsoleWriteGuard } from "@/components/admin/ads-console/use-ads-console-write-guard";
import { useAdsConsoleDelete } from "@/components/admin/ads-console/use-ads-console-delete";
import { AdsConsoleEditPanel } from "@/components/admin/ads-console/form/AdsConsoleEditPanel";
import { adsConsoleDetailHref } from "@/lib/admin/ads-console/kinds";
import { AdsConsoleDomainLockNote } from "@/components/admin/ads-console/AdsConsoleDomainLockNote";
import { adsConsoleScopedHref, type AdsConsoleLockedDomain } from "@/lib/admin/ads-console/domain-lock";
import type { AdminActionKind } from "@/lib/admin/operator-ux/admin-action-levels";
import {
  AdsConsoleActionPanel,
  adsConsoleActionNeedsChoice,
  pickPreviewRefund,
  type AdsConsoleChoice,
  type AdsConsoleExtendLimit,
} from "./AdsConsoleActionPanel";

/** 조치 → 확인 단계 동작 (`admin-action-levels.ts` — 광고 조치는 사유만, 재입력 없음) */
const CONFIRM_ACTION: Record<AdsConsoleApiAction, AdminActionKind> = {
  approve: "approve",
  reject: "reject",
  request_changes: "reject",
  start: "exposeStart",
  pause: "pause",
  resume: "adResume",
  end: "end",
  preview_end: "end",
  sanction_end: "adForceEnd",
  extend_free: "extend",
  extend_paid: "extend",
  edit_period: "extend",
  copy: "save",
  delete: "adDelete",
  undelete: "adUndelete",
};

/** 확인 엔진 설명 문구 키 (조치별) */
const DESC_KEY: Partial<Record<AdsConsoleApiAction, string>> = {
  approve: "ads_console_approve_desc",
  reject: "ads_console_reject_desc",
  request_changes: "ads_console_request_changes_desc",
  start: "ads_console_start_desc",
  end: "ads_console_end_free_desc",
};

const k = (s: string) => s as MessageKey;

type ItemResponse = {
  ok?: boolean;
  error?: string;
  row?: AdsConsoleRow;
  editHref?: string | null;
  buttons?: AdsConsoleButton[];
  endHasRefundChoice?: boolean;
  version?: { lifecycle: string; updatedAt: string } | null;
  /** 처리자 이름(actorName)은 읽기 함수가 채우면 보인다 — 없으면 「처리자 확인 못 함」 */
  history?: Array<{
    at: string;
    action: string;
    actorId: string | null;
    actorName?: string | null;
    reason: string | null;
  }>;
  reportCount?: number | null;
  money?: Array<{
    at: string;
    entryType: string;
    amount: number;
    currency: "point" | "cash";
  }>;
  /** 피드 배너 소재 — 휴대폰용 2:1 · 넓은 화면용 3.6:1 */
  creative?: { mobile: string | null; wide: string | null } | null;
  /** 무료 연장·기간 수정 입력 상한 (서버 `loadAdsConsoleExtendLimit` — 처리 함수와 같은 값) */
  extendLimit?: { maxDays: number | null; capEndAt: string | null } | null;
};

function Field({
  labelKey,
  children,
}: {
  labelKey: string;
  children: React.ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div className="grid grid-cols-1 gap-1 border-b border-sam-border-soft px-4 py-3 last:border-b-0 sm:grid-cols-[160px_1fr] sm:px-5">
      <div className="text-[13px] text-sam-muted">{t(k(labelKey))}</div>
      <div className="min-w-0 text-[14px] text-sam-fg">{children}</div>
    </div>
  );
}

/** 결제·환불 칸 · 확인창의 환불/환급 한 줄 (전액 환불 = 반려·취소 · 환급 = 중간 종료 남은 기간) */
function refundLineKey(payStatus: string): string {
  return payStatus === "partial_refund"
    ? "ads_console_money_refund_partial"
    : "ads_console_money_refund_full";
}

const FEED_KINDS: ReadonlySet<AdsConsoleKind> = new Set([
  "feed_member",
  "feed_admin",
  "feed_event",
]);

export function AdsConsoleDetailPage({
  kind,
  id,
  reportId = null,
  lockedDomain,
}: {
  kind: AdsConsoleKind;
  id: string;
  /**
   * 범위판(`/admin/community/ads/[kind]/[id]`) — 고정 도메인 밖 광고면 내용·버튼 대신 「정보 공유 광고가 아님」 안내와 목록 링크만,
   * 화면 안 링크(목록·수정·복사·되돌아오기)는 범위판 주소로. 없으면 공통 화면 동작 그대로.
   */
  lockedDomain?: AdsConsoleLockedDomain;
  /** 제재 › 신고된 광고에서 왔을 때 그 신고 id — 제재 종료 때 함께 보내 신고를 처리됨으로 기록한다 */
  reportId?: string | null;
}) {
  const { t, language } = useI18n();
  const toast = useAdminToast();
  const ko = language !== "en";
  const lang = ko ? "ko" : "en";
  const [item, setItem] = useState<ItemResponse | null>(null);
  const [error, setError] = useState<{ code: string; status?: number } | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [choiceAction, setChoiceAction] = useState<AdsConsoleApiAction | null>(
    null
  );
  /** 쓰기 권한 — 목록과 같은 확인(`useAdsConsoleWriteGuard` · 배달 광고·매장 팝업은 처리기가 business 키 판정) */
  const writeGuard = useAdsConsoleWriteGuard();
  /** 수정 모드 (설계 plan-v4 §6-3) — `?edit=1` 이면 같은 화면의 칸이 입력칸으로 바뀐다 (옛 편집 화면으로 넘기지 않음) */
  const searchParams = useSearchParams();
  const router = useRouter();
  const editing = searchParams?.get("edit") === "1";
  const detailHref = `${adsConsoleScopedHref(adsConsoleDetailHref(kind, id), lockedDomain)}${
    reportId ? `?reportId=${encodeURIComponent(reportId)}` : ""
  }`;
  const listHref = adsConsoleScopedHref("/admin/advertising/ads", lockedDomain);
  const [pending, setPending] = useState(false);
  const [previewRefund, setPreviewRefund] = useState<number | null | undefined>(
    undefined
  );
  const [extendLimit, setExtendLimit] =
    useState<AdsConsoleExtendLimit>(undefined);
  const [result, setResult] = useState<
    | { ok: true; message: string }
    | { ok: false; code: string; message?: string }
    | null
  >(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const q = new URLSearchParams({ kind, id, lang });
      const res = await fetch(`/api/admin/ads-console/item?${q.toString()}`, {
        credentials: "include",
        cache: "no-store",
      });
      const j = (await res.json().catch(() => ({}))) as ItemResponse;
      if (!res.ok || !j.ok || !j.row) {
        setError({ code: j.error ?? "load_failed", status: res.status });
        return;
      }
      setItem(j);
    } catch {
      setError({ code: "network_error" });
    } finally {
      setLoading(false);
    }
  }, [kind, id, lang]);

  useEffect(() => {
    void load();
  }, [load]);

  const post = useCallback(
    async (action: AdsConsoleApiAction, payload: Record<string, unknown>) => {
      const res = await fetch("/api/admin/ads-console/action", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind,
          id,
          action,
          payload: {
            ...payload,
            lang,
            expectedLifecycle: item?.version?.lifecycle,
            expectedUpdatedAt:
              item?.version?.updatedAt ??
              (kind === "intro" ? item?.row?.at : undefined),
          },
          // 범위판 = 서버가 원장 행 도메인을 다시 확인 (정보 공유 5단계 D1 · 범위 밖 403 out_of_scope)
          ...(lockedDomain ? { scope: lockedDomain } : {}),
        }),
      });
      const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      return { ok: res.ok && j.ok === true, status: res.status, body: j };
    },
    [kind, id, lang, item, lockedDomain]
  );

  /** 삭제·되살리기 = 목록과 같은 흐름 (미리보기 → 종료 사유 → 확인창 → 실행) */
  const deleteFlow = useAdsConsoleDelete({ onDone: load, onResult: setResult, scope: lockedDomain });

  const runPreview = useCallback(async () => {
    setPreviewRefund(undefined);
    try {
      const r = await post("preview_end", { endReason: "operator" });
      setPreviewRefund(r.ok ? pickPreviewRefund(r.body) : null);
    } catch {
      setPreviewRefund(null);
    }
  }, [post]);

  /** 연장 상한·하루 금액 — 피드 배너 = 처리 함수 상한 · DIPICK = 연장 정책(상품·가격과 같은 읽기). 연장을 누를 때만 읽는다. */
  const loadExtendLimit = useCallback(async () => {
    setExtendLimit(undefined);
    if (item?.extendLimit) {
      // 상위노출(처음 종료일 + 90일 남은 일수) · 피드 배너 회원 신청(상품 「연장 최대 일수」)
      setExtendLimit({
        maxDays: item.extendLimit.maxDays,
        dayPriceMinor: null,
      });
      return;
    }
    if (FEED_KINDS.has(kind)) {
      setExtendLimit({
        maxDays: FEED_AD_EXTEND_MAX_DAYS_DEFAULT,
        dayPriceMinor: null,
      });
      return;
    }
    try {
      const res = await fetch("/api/admin/delivery-ads/commercial", {
        credentials: "include",
        cache: "no-store",
      });
      const j = (await res.json().catch(() => ({}))) as {
        catalog?: {
          extensionPolicy?: {
            extensionEnabled?: boolean;
            maximumExtensionDays?: number;
            additionalDayPriceMinor?: number | null;
          };
        };
      };
      const p = res.ok ? j.catalog?.extensionPolicy : null;
      setExtendLimit({
        maxDays:
          p && Number.isFinite(Number(p.maximumExtensionDays))
            ? Number(p.maximumExtensionDays)
            : null,
        dayPriceMinor: p?.additionalDayPriceMinor ?? null,
      });
    } catch {
      setExtendLimit({ maxDays: null, dayPriceMinor: null });
    }
  }, [kind, item]);

  /** 확인 엔진(사유 입력) → 조치 API. choice = 고르기 칸 값 · summary = 확인창에 보일 고른 내용 */
  const run = useCallback(
    async (
      action: AdsConsoleApiAction,
      choice: AdsConsoleChoice,
      summary: string | null
    ) => {
      const row0 = item?.row;
      if (!row0) return;
      // 운영 귀책 종료(환불·환급) = 돈 처리 → 재무 키 (버튼 단계는 귀책 전이라 여기서 다시 본다)
      if (!writeGuard.allowed(kind, action, choice.endReason ?? null)) {
        toast.error(writeGuard.reason(kind, action, choice.endReason ?? null) ?? t("admin_access_no_permission_for_action"));
        return;
      }
      const label = t(
        adsConsoleActionKey(
          action === "preview_end"
            ? "end"
            : action === "edit_period"
            ? "edit"
            : action
        )
      );
      const danger =
        action === "reject" ||
        action === "end" ||
        action === "sanction_end" ||
        action === "delete";
      // 승인·반려 = 승인 대기 목록과 같은 돈 미리보기 (money-preview.ts)
      const moneyLine =
        action === "approve" ||
        action === "reject" ||
        action === "request_changes"
          ? approvalMoneyLine(
              approvalMoneyPreview({
                currency: row0.currency,
                payAmount: row0.payAmount,
                payStatus: row0.payStatus,
              }),
              action,
              t,
              lang,
              {
                requestChangesAsReject: adsConsoleRequestChangesIsReject(
                  row0.kind
                ),
              }
            )
          : null;
      const confirmed = await confirmAdminAction({
        ko,
        action: CONFIRM_ACTION[action],
        destructive: danger,
        title: t(k("ads_console_dialog_title"), {
          action: label,
          title: row0.title || t(k("ads_console_unnamed_ad")),
        }),
        description: [
          summary,
          DESC_KEY[action] && !summary ? t(k(DESC_KEY[action]!)) : null,
          moneyLine,
        ]
          .filter(Boolean)
          .join("\n"),
        confirmLabel: label,
        reasonPlaceholder: t(k("ads_console_dialog_reason_placeholder")),
      });
      if (!confirmed.ok) return;
      setPending(true);
      try {
        const reason = confirmed.reason ?? "";
        const r = await post(action, {
          ...choice,
          reason,
          memo: action === "sanction_end" ? reason : undefined,
          reportId: action === "sanction_end" && reportId ? reportId : undefined,
        });
        const holdKeptKey = adsConsoleApproveHoldKeptMessageKey(r.body);
        if (holdKeptKey) {
          // 자리가 차서 승인 안 됨 — 신청은 승인 대기 · 보류 포인트 그대로 (마무리 R1, FB-P09). 닫을 때까지 남는 공용 토스트
          setResult(null);
          toast.error(t(holdKeptKey));
          await load();
        } else if (!r.ok) {
          // 409 action_not_allowed = 판정 표가 막은 조치 → 이유 문구를 보이고 최신 상태로 다시 읽는다
          const fail = adsConsoleActionFailureOf(r.status, r.body);
          setResult(
            fail.reasonKey
              ? { ok: false, code: fail.code, message: t(fail.reasonKey) }
              : { ok: false, code: fail.code }
          );
          if (fail.reload) await load();
        } else {
          setResult({ ok: true, message: t(k("ads_console_result_done")) });
          setChoiceAction(null);
          await load();
        }
      } catch {
        setResult({ ok: false, code: "network_error" });
      } finally {
        setPending(false);
      }
    },
    [item, ko, post, load, t, lang, reportId, toast, kind, writeGuard]
  );

  const loadedRow = item?.row ?? null;
  /** 범위판에서 고정 도메인 밖 광고 = 내용·버튼을 그리지 않는다 */
  const outOfScope = Boolean(lockedDomain && loadedRow && loadedRow.domain !== lockedDomain);
  const row = outOfScope ? null : loadedRow;
  const introLocaleNote = row ? adsConsoleIntroLocaleNoteKey(row) : null;
  const statusLabel = row
    ? row.status === "ended" && row.expired
      ? t(k("ads_console_status_ended_expired"))
      : t(adsConsoleStatusKey(row.status))
    : "";
  const advertiserName = row
    ? (() => {
        const n = adsConsoleAdvertiserNameKey(row);
        return "name" in n ? n.name : t(n.key);
      })()
    : "";
  const pendingMoney =
    row && row.status === "pending" && row.currency !== "free"
      ? approvalMoneyPreview({
          currency: row.currency,
          payAmount: row.payAmount,
          payStatus: row.payStatus,
        })
      : null;

  return (
    <div className={ADS_CONSOLE_PAGE_CLASS} data-ads-console-detail={kind}>
      <AdminPageHeader
        title={
          row
            ? `${t(adsConsoleGroupKey(row.group))} · ${statusLabel}`
            : t(k("ads_console_menu_all"))
        }
        backHref={listHref}
      />
      {lockedDomain ? <AdsConsoleDomainLockNote domain={lockedDomain} /> : null}
      {outOfScope ? (
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-3 py-2"
          data-ads-console-out-of-scope="1"
        >
          <p className="text-[13px] text-sam-fg">{t("admin_info_share_ads_not_in_scope")}</p>
          <AdminActionLink href={listHref} size="sm" variant="secondary">
            {t(k("ads_console_back_to_list"))}
          </AdminActionLink>
        </div>
      ) : null}
      <AdminResultBanner
        ko={ko}
        result={result}
        onClose={() => setResult(null)}
      />
      {row?.endedReason === "event_inline_not_served" ? (
        <p
          className="text-[13px] text-sam-warning"
          data-ads-console-not-served="1"
        >
          {t(k("ads_console_reason_event_inline_not_served"))}
        </p>
      ) : null}
      {introLocaleNote ? (
        <p className="text-[13px] text-sam-warning" data-ads-console-intro-locale={row?.introLocale ?? ""}>
          {t(introLocaleNote)}
        </p>
      ) : null}
      {row?.servingBlock ? (
        <p className="text-[13px] text-sam-warning" data-ads-console-serving-block={row.servingBlock}>
          {t(k(`ads_console_serving_block_${row.servingBlock}`))}
        </p>
      ) : null}
      {loading && !item ? <AdminLoadingState ko={ko} /> : null}
      {error ? (
        error.status === 404 ? (
          <AdminEmptyState ko={ko} message={t(k("ads_console_not_found"))} />
        ) : (
          <AdminErrorState
            ko={ko}
            code={error.code}
            httpStatus={error.status}
            onRetry={() => void load()}
          />
        )
      ) : null}

      {row && item ? (
        <>
          {editing ? (
            <AdsConsoleEditPanel
              kind={kind}
              id={id}
              title={row.title || t(k("ads_console_unnamed_ad"))}
              scope={lockedDomain}
              onCancel={() => router.replace(detailHref)}
              onSaved={() => {
                setResult({ ok: true, message: t("ads_v4_b_saved") });
                router.replace(detailHref);
                void load();
              }}
            />
          ) : (
            <div
              className="rounded-ui-rect border border-sam-border bg-sam-surface p-3"
              data-ads-console-cta-bar="1"
            >
              <div className="mb-2 text-[13px] font-medium text-sam-fg">
                {t(k("ads_console_buttons_title"))}
              </div>
              <div className="flex flex-wrap gap-2">
                {(item.buttons ?? []).map((b) => {
                  const label = b.labelKey ? t(k(b.labelKey)) : t(adsConsoleActionKey(b.action));
                  const variant =
                    b.tone === "danger"
                      ? "danger"
                      : b.tone === "primary"
                      ? "primary"
                      : "secondary";
                  if (b.enabled && b.mode === "link" && b.href) {
                    return (
                      <AdminActionLink
                        key={b.action}
                        href={adsConsoleScopedHref(b.href, lockedDomain)}
                        variant={variant}
                        size="sm"
                        data-ads-console-action={b.action}
                      >
                        {label}
                      </AdminActionLink>
                    );
                  }
                  return (
                    <AdminGuardedButton
                      guardPath={adsConsoleWriteGuardPath(kind)}
                      key={b.action}
                      size="sm"
                      variant={variant}
                      disabled={
                        !b.enabled || pending || deleteFlow.pendingKey != null
                      }
                      title={b.reasonKey ? t(k(b.reasonKey)) : undefined}
                      data-ads-console-action={b.action}
                      onClick={() => {
                        if (!b.enabled || !writeGuard.allowed(kind, b.action)) return;
                        // 상위노출 「수정」(API 방식) = 기간 수정 창
                        const a = (
                          b.action === "edit" ? "edit_period" : b.action
                        ) as AdsConsoleApiAction;
                        if (a === "delete" || a === "undelete") {
                          setChoiceAction(null);
                          void (a === "delete"
                            ? deleteFlow.startDelete(row)
                            : deleteFlow.startUndelete(row));
                          return;
                        }
                        deleteFlow.cancel();
                        if (
                          adsConsoleActionNeedsChoice(
                            a,
                            item.endHasRefundChoice === true
                          )
                        ) {
                          setChoiceAction(a);
                          if (
                            a === "extend_free" ||
                            a === "extend_paid" ||
                            a === "edit_period"
                          )
                            void loadExtendLimit();
                        } else void run(a, {}, null);
                      }}
                    >
                      {label}
                    </AdminGuardedButton>
                  );
                })}
              </div>
              {(item.buttons ?? []).some((b) => !b.enabled && b.reasonKey) ? (
                <ul
                  className="mt-2 space-y-0.5 text-[12px] text-sam-muted"
                  data-ads-console-disabled-reasons="1"
                >
                  {(item.buttons ?? [])
                    .filter((b) => !b.enabled && b.reasonKey)
                    .map((b) => (
                      <li key={b.action}>
                        {b.labelKey ? t(k(b.labelKey)) : t(adsConsoleActionKey(b.action))} —{" "}
                        {t(k(b.reasonKey!))}
                      </li>
                    ))}
                </ul>
              ) : null}
            </div>
          )}

          {deleteFlow.panel}

          {choiceAction ? (
            <AdsConsoleActionPanel
              action={choiceAction}
              row={row}
              pending={pending}
              previewRefund={previewRefund}
              onPreview={() => void runPreview()}
              onCancel={() => setChoiceAction(null)}
              onNext={(choice, summary) =>
                void run(choiceAction, choice, summary)
              }
              extendLimit={extendLimit}
              periodCapEndAt={item.extendLimit?.capEndAt ?? null}
            />
          ) : null}

          <AdminCard>
            <Field labelKey="ads_console_sec_advertiser">
              {t(adsConsoleClassKey(row.advertiserClass))} · {advertiserName} ·{" "}
              {t(adsConsoleCurrencyKey(row.currency))}
            </Field>
            {/* 수정 모드에서는 위 폼이 이 칸들을 대신한다 */}
            {!editing ? (
              <>
                <Field labelKey="ads_console_sec_location">
                  {t(adsConsoleDomainKey(row.domain))}
                  {adsConsoleLocationLabel(row, ko)
                    ? ` · ${adsConsoleLocationLabel(row, ko)}`
                    : ""}
                </Field>
                <Field labelKey="ads_console_sec_creative">
                  {row.imageUrl ||
                  item?.creative?.mobile ||
                  item?.creative?.wide ? (
                    <div
                      className="flex flex-wrap items-end gap-3"
                      data-ads-console-creative="1"
                    >
                      {/* 그림 틀 = 종류별 (`adsConsoleCreativeFrames`): 라운지 피드 배너 2:1·3.6:1 · 마켓 피드 배너 3:1 한 장 · 그 밖 기기별 미리보기 */}
                      {adsConsoleCreativeFrames(row).map((d) => (
                        <figure
                          key={d}
                          className="space-y-1"
                          data-ads-console-creative-frame={d}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={
                              (d === "wide"
                                ? item?.creative?.wide ?? item?.creative?.mobile
                                : d === "mobile" || d === "market"
                                ? item?.creative?.mobile ?? item?.creative?.wide
                                : null) ??
                              row.imageUrl ??
                              ""
                            }
                            alt={row.title ?? ""}
                            className={[
                              "rounded-ui-rect border border-sam-border object-cover",
                              d === "market"
                                ? "aspect-[3/1] w-72"
                                : d === "mobile"
                                ? "aspect-[2/1] w-40"
                                : d === "wide"
                                ? "aspect-[18/5] w-72"
                                : d === "phone"
                                ? "h-20 w-40"
                                : d === "tablet"
                                ? "h-20 w-56"
                                : "h-20 w-72",
                            ].join(" ")}
                          />
                          <figcaption className="text-[12px] text-sam-muted">
                            {t(k(`ads_console_creative_${d}`))}
                          </figcaption>
                        </figure>
                      ))}
                    </div>
                  ) : (
                    <span className="text-sam-muted">
                      {t(k("ads_console_creative_none"))}
                    </span>
                  )}
                </Field>
                <Field labelKey="ads_console_sec_link">
                  {adsConsoleDestinationIsImageOnly(row.destination) ? (
                    <span data-ads-console-link-none="1">
                      {t(k("feed_ad_dest_none_image_only"))}
                    </span>
                  ) : row.destination ? (
                    row.destination.startsWith("/") ? (
                      <Link
                        href={row.destination}
                        className="break-all hover:underline"
                      >
                        {row.destination}
                      </Link>
                    ) : (
                      <span className="break-all">{row.destination}</span>
                    )
                  ) : (
                    <span className="text-sam-muted">
                      {t(k("ads_console_link_none"))}
                    </span>
                  )}
                </Field>
                <Field labelKey="ads_console_sec_period">
                  {(() => {
                    const p = formatAdsConsolePeriod(row.startAt, row.endAt);
                    return `${p.start ?? "—"} ~ ${
                      p.end ?? t(k("ads_console_period_open"))
                    } (PHT)`;
                  })()}
                </Field>
              </>
            ) : null}
            <Field labelKey="ads_console_sec_money">
              {row.currency === "free" ? (
                t(k("ads_console_money_free"))
              ) : (
                <div className="space-y-1">
                  <div>
                    {t(k("ads_console_money_pay"), {
                      amount:
                        formatAdsConsoleMoney(
                          row.currency,
                          row.payAmount,
                          lang
                        ) ?? "—",
                    })}{" "}
                    ·{" "}
                    {t(adsConsolePayStatusKey(row.payStatus), {
                      amount:
                        formatAdsConsoleMoney(
                          row.currency,
                          row.refundAmount,
                          lang
                        ) ?? "—",
                    })}
                  </div>
                  {row.refundAmount != null &&
                  row.payStatus !== "partial_refund" ? (
                    <div>
                      {t(k(refundLineKey(row.payStatus)), {
                        amount:
                          formatAdsConsoleMoney(
                            row.currency,
                            row.refundAmount,
                            lang
                          ) ?? "—",
                      })}
                    </div>
                  ) : null}
                  {pendingMoney ? (
                    <div
                      className="space-y-0.5 text-[13px] text-sam-fg"
                      data-ads-console-approval-money="1"
                    >
                      <p>
                        {approvalMoneyLine(pendingMoney, "approve", t, lang)}
                      </p>
                      <p>
                        {approvalMoneyLine(pendingMoney, "reject", t, lang)}
                      </p>
                    </div>
                  ) : null}
                  {(item.money ?? []).length ? (
                    <ul
                      className="text-[13px] text-sam-muted"
                      data-ads-console-money-log="1"
                    >
                      {(item.money ?? []).map((m, i) => (
                        <li key={`${m.at}:${i}`}>
                          {formatAdminManilaDateTime(m.at)} ·{" "}
                          {t(
                            k(
                              m.entryType === "ad_purchase"
                                ? "ads_console_money_entry_ad_purchase"
                                : m.entryType === "ad_refund"
                                ? "ads_console_money_entry_ad_refund"
                                : "ads_console_money_entry_other"
                            )
                          )}{" "}
                          ·{" "}
                          {formatAdsConsoleMoney(
                            m.currency,
                            Math.abs(m.amount),
                            lang
                          ) ?? "—"}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              )}
            </Field>
            <Field labelKey="ads_console_sec_perf">
              {row.impressions == null && row.clicks == null
                ? t(k("ads_console_perf_none"))
                : t(k("ads_console_perf_value"), {
                    imp: formatAdminNumber(row.impressions ?? 0),
                    clk: formatAdminNumber(row.clicks ?? 0),
                  })}
            </Field>
            <Field labelKey="ads_console_sec_reports">
              {item.reportCount == null
                ? t(k("ads_console_reports_none"))
                : t(k("ads_console_reports_value"), {
                    n: formatAdminNumber(item.reportCount),
                  })}
            </Field>
            <Field labelKey="ads_console_sec_history">
              {(item.history ?? []).length ? (
                <ul
                  className="space-y-1 text-[13px]"
                  data-ads-console-history="1"
                >
                  {(item.history ?? []).map((h, i) => (
                    <li key={`${h.at}:${i}`}>
                      {formatAdminManilaDateTime(h.at)} ·{" "}
                      {t(adsConsoleHistoryActionKey(h.action))} ·{" "}
                      {h.actorName
                        ? t(k("ads_console_history_by"), { name: h.actorName })
                        : t(k("ads_console_history_by_unknown"))}
                      {h.reason ? ` · ${h.reason}` : ""}
                    </li>
                  ))}
                </ul>
              ) : (
                <span className="text-sam-muted">
                  {t(k("ads_console_history_empty"))}
                </span>
              )}
            </Field>
          </AdminCard>

          {kind === "delivery_banner" || kind === "delivery_sponsored" ? (
            // 배달 광고 운영 메시지 — 사장님이 보낸 메시지를 관리자가 읽고 답한다.
            // 옛 배달 광고 상세(AdminDeliveryAdDetailWorkspace)에만 있다가 2026-12-04 9단계 부품 삭제(e087c39ea)로 사라졌던 것을 복구(2026-12-05).
            <AdminCard>
              <div data-ads-console-delivery-ops="1">
                <DeliveryAdOperationsPanel
                  actorRole="admin"
                  productKind={kind === "delivery_banner" ? "banner" : "store_sponsored"}
                  campaignId={id}
                />
              </div>
            </AdminCard>
          ) : null}

          <div className="flex items-center gap-2">
            <AdminToneBadge tone={adsConsoleStatusTone(row.status)}>
              {statusLabel}
            </AdminToneBadge>
            {row.endedReason === "event_inline_not_served" ? (
              <span className="text-[12px] text-sam-muted">
                {t(k("ads_console_reason_event_inline_not_served"))}
              </span>
            ) : null}
            <AdminActionLink
              href={listHref}
              size="sm"
              variant="ghost"
            >
              {t(k("ads_console_back_to_list"))}
            </AdminActionLink>
          </div>
        </>
      ) : null}
    </div>
  );
}
