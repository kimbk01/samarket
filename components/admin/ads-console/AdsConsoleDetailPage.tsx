"use client";

/**
 * 광고 상세 (설계 plan.html v3 §5 · 시안 8-3) — 모든 광고 같은 화면·같은 버튼.
 * 칸 순서: 광고주(구분·이름·결제 단위) → 나오는 곳 → 그림(기기별 미리보기) → 연결 → 기간 → 결제·환불 → 노출 수·누름 수 → 신고 → 이력.
 * 버튼 = 판정 표(`lib/admin/ads-console/action-matrix.ts`)가 DB 상태 값으로 정한 목록 · 흐린 버튼은 이유를 함께 보인다.
 */
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminCard } from "@/components/admin/AdminCard";
import { AdminActionButton, AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { AdminErrorState, AdminLoadingState, AdminResultBanner } from "@/components/admin/ui/AdminStateViews";
import { AdminToneBadge } from "@/components/admin/ui/AdminToneBadge";
import type { MessageKey } from "@/lib/i18n/messages";
import type {
  AdsConsoleApiAction,
  AdsConsoleButton,
  AdsConsoleKind,
  AdsConsoleRow,
} from "@/lib/admin/ads-console/types";
import {
  adsConsoleActionKey,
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
} from "@/lib/admin/ads-console/display";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { formatAdminNumber } from "@/lib/admin/ui-standard/admin-format";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { useAdminWriteGuard } from "@/components/admin/access/use-admin-route-access";
import type { AdminActionKind } from "@/lib/admin/operator-ux/admin-action-levels";
import {
  AdsConsoleActionPanel,
  adsConsoleActionNeedsChoice,
  pickPreviewRefund,
  type AdsConsoleChoice,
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
  copy: "save",
  delete: "adDelete",
  undelete: "adUndelete",
};

/** 확인 엔진 설명 문구 키 (조치별) */
const DESC_KEY: Partial<Record<AdsConsoleApiAction, string>> = {
  approve: "ads_console_approve_desc",
  reject: "ads_console_reject_desc",
  request_changes: "ads_console_request_changes_desc",
  delete: "ads_console_delete_desc",
  undelete: "ads_console_undelete_desc",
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
  history?: Array<{ at: string; action: string; actorId: string | null; reason: string | null }>;
  reportCount?: number | null;
  money?: Array<{ at: string; entryType: string; amount: number; currency: "point" | "cash" }>;
};

function Field({ labelKey, children }: { labelKey: string; children: React.ReactNode }) {
  const { t } = useI18n();
  return (
    <div className="grid grid-cols-1 gap-1 border-b border-sam-border-soft px-4 py-3 last:border-b-0 sm:grid-cols-[160px_1fr] sm:px-5">
      <div className="text-[13px] text-sam-muted">{t(k(labelKey))}</div>
      <div className="min-w-0 text-[14px] text-sam-fg">{children}</div>
    </div>
  );
}

export function AdsConsoleDetailPage({ kind, id }: { kind: AdsConsoleKind; id: string }) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const lang = ko ? "ko" : "en";
  const [item, setItem] = useState<ItemResponse | null>(null);
  const [error, setError] = useState<{ code: string; status?: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [choiceAction, setChoiceAction] = useState<AdsConsoleApiAction | null>(null);
  /** 쓰기 권한 = ads 키 (접근표 `/admin/advertising/ads` action). 배달 광고·매장 팝업은 business 키를 처리기가 판정 */
  const adsGuard = useAdminWriteGuard("/admin/advertising/ads");
  /** 상위노출은 옛 화면 접근표(같은 ads 키)를 그대로 — 거래 메뉴만 보는 관리자 규칙(TRADE 보기)과 같은 판정 */
  const tradeBoostGuard = useAdminWriteGuard("/admin/trade/promotions");
  const communityBoostGuard = useAdminWriteGuard("/admin/community/promotions");
  const writeGuard =
    kind === "trade_promotion" ? tradeBoostGuard : kind === "community_promotion" ? communityBoostGuard : adsGuard;
  const businessKind = kind === "delivery_banner" || kind === "delivery_sponsored" || kind === "popup_owner";
  const [pending, setPending] = useState(false);
  const [previewRefund, setPreviewRefund] = useState<number | null | undefined>(undefined);
  const [result, setResult] = useState<{ ok: true; message: string } | { ok: false; code: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const q = new URLSearchParams({ kind, id, lang });
      const res = await fetch(`/api/admin/ads-console/item?${q.toString()}`, { credentials: "include", cache: "no-store" });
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
            expectedUpdatedAt: item?.version?.updatedAt ?? (kind === "intro" ? item?.row?.at : undefined),
          },
        }),
      });
      const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      return { ok: res.ok && j.ok === true, status: res.status, body: j };
    },
    [kind, id, lang, item]
  );

  const runPreview = useCallback(async () => {
    setPreviewRefund(undefined);
    try {
      const r = await post("preview_end", { endReason: "operator" });
      setPreviewRefund(r.ok ? pickPreviewRefund(r.body) : null);
    } catch {
      setPreviewRefund(null);
    }
  }, [post]);

  /** 확인 엔진(사유 입력) → 조치 API. choice = 고르기 칸 값 · summary = 확인창에 보일 고른 내용 */
  const run = useCallback(
    async (action: AdsConsoleApiAction, choice: AdsConsoleChoice, summary: string | null) => {
      const row0 = item?.row;
      if (!row0) return;
      const label = t(adsConsoleActionKey(action === "preview_end" ? "end" : action));
      const danger = action === "reject" || action === "end" || action === "sanction_end" || action === "delete";
      const confirmed = await confirmAdminAction({
        ko,
        action: CONFIRM_ACTION[action],
        destructive: danger,
        title: t(k("ads_console_dialog_title"), { action: label, title: row0.title || t(k("ads_console_advertiser_unnamed")) }),
        description: [summary, DESC_KEY[action] && !summary ? t(k(DESC_KEY[action]!)) : null].filter(Boolean).join("\n"),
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
        });
        if (!r.ok) {
          setResult({ ok: false, code: String(r.body.error ?? r.body.reasonKey ?? `http_${r.status}`) });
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
    [item, ko, post, load, t]
  );

  const row = item?.row ?? null;

  return (
    <div className="space-y-4" data-ads-console-detail={kind}>
      <AdminPageHeader
        title={
          row
            ? `${t(adsConsoleGroupKey(row.group))} · ${
                row.status === "ended" && row.expired ? t(k("ads_console_status_ended_expired")) : t(adsConsoleStatusKey(row.status))
              }`
            : t(k("ads_console_menu_all"))
        }
        backHref="/admin/advertising/ads"
      />
      <AdminResultBanner ko={ko} result={result} onClose={() => setResult(null)} />
      {loading && !item ? <AdminLoadingState ko={ko} /> : null}
      {error ? (
        error.status === 404 ? (
          <p className="text-[14px] text-sam-muted">{t(k("ads_console_not_found"))}</p>
        ) : (
          <AdminErrorState ko={ko} code={error.code} httpStatus={error.status} onRetry={() => void load()} />
        )
      ) : null}

      {row && item ? (
        <>
          <div className="rounded-ui-rect border border-sam-border bg-sam-surface p-3" data-ads-console-cta-bar="1">
            <div className="mb-2 text-[13px] font-medium text-sam-fg">{t(k("ads_console_buttons_title"))}</div>
            <div className="flex flex-wrap gap-2">
              {(item.buttons ?? []).map((b) => {
                const label = t(adsConsoleActionKey(b.action));
                const variant = b.tone === "danger" ? "danger" : b.tone === "primary" ? "primary" : "secondary";
                if (b.enabled && b.mode === "link" && b.href) {
                  return (
                    <AdminActionLink key={b.action} href={b.href} variant={variant} size="sm" data-ads-console-action={b.action}>
                      {label}
                    </AdminActionLink>
                  );
                }
                return (
                  <AdminActionButton
                    key={b.action}
                    size="sm"
                    variant={variant}
                    disabled={!b.enabled || pending}
                    title={b.reasonKey ? t(k(b.reasonKey)) : undefined}
                    data-ads-console-action={b.action}
                    onClick={() => {
                      if (!b.enabled) return;
                      if (!businessKind && !writeGuard.guard()) return;
                      const a = b.action as AdsConsoleApiAction;
                      if (adsConsoleActionNeedsChoice(a, item.endHasRefundChoice === true)) setChoiceAction(a);
                      else void run(a, {}, null);
                    }}
                  >
                    {label}
                  </AdminActionButton>
                );
              })}
              {item.editHref ? (
                <AdminActionLink href={item.editHref} size="sm" variant="ghost" data-ads-console-open-editor="1">
                  {t(k("ads_console_open_editor"))}
                </AdminActionLink>
              ) : null}
            </div>
            {(item.buttons ?? []).some((b) => !b.enabled && b.reasonKey) ? (
              <ul className="mt-2 space-y-0.5 text-[12px] text-sam-muted" data-ads-console-disabled-reasons="1">
                {(item.buttons ?? [])
                  .filter((b) => !b.enabled && b.reasonKey)
                  .map((b) => (
                    <li key={b.action}>
                      {t(adsConsoleActionKey(b.action))} — {t(k(b.reasonKey!))}
                    </li>
                  ))}
              </ul>
            ) : null}
          </div>

          {choiceAction ? (
            <AdsConsoleActionPanel
              action={choiceAction}
              row={row}
              pending={pending}
              previewRefund={previewRefund}
              onPreview={() => void runPreview()}
              onCancel={() => setChoiceAction(null)}
              onNext={(choice, summary) => void run(choiceAction, choice, summary)}
            />
          ) : null}

          <AdminCard>
            <Field labelKey="ads_console_sec_advertiser">
              {t(adsConsoleClassKey(row.advertiserClass))} ·{" "}
              {row.advertiserClass === "operator" && !row.advertiserName
                ? t(k("ads_console_advertiser_operator"))
                : row.advertiserName || t(k("ads_console_advertiser_unnamed"))}{" "}
              · {t(adsConsoleCurrencyKey(row.currency))}
            </Field>
            <Field labelKey="ads_console_sec_location">
              {t(adsConsoleDomainKey(row.domain))}
              {adsConsoleLocationLabel(row, ko) ? ` · ${adsConsoleLocationLabel(row, ko)}` : ""}
            </Field>
            <Field labelKey="ads_console_sec_creative">
              {row.imageUrl ? (
                <div className="flex flex-wrap items-end gap-3" data-ads-console-creative="1">
                  {(["phone", "tablet", "pc"] as const).map((d) => (
                    <figure key={d} className="space-y-1">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={row.imageUrl!}
                        alt={row.title ?? ""}
                        className={[
                          "rounded-ui-rect border border-sam-border object-cover",
                          d === "phone" ? "h-20 w-40" : d === "tablet" ? "h-20 w-56" : "h-20 w-72",
                        ].join(" ")}
                      />
                      <figcaption className="text-[12px] text-sam-muted">{t(k(`ads_console_creative_${d}`))}</figcaption>
                    </figure>
                  ))}
                </div>
              ) : (
                <span className="text-sam-muted">{t(k("ads_console_creative_none"))}</span>
              )}
            </Field>
            <Field labelKey="ads_console_sec_link">
              {row.destination ? (
                row.destination.startsWith("/") ? (
                  <Link href={row.destination} className="break-all hover:underline">
                    {row.destination}
                  </Link>
                ) : (
                  <span className="break-all">{row.destination}</span>
                )
              ) : (
                <span className="text-sam-muted">{t(k("ads_console_link_none"))}</span>
              )}
            </Field>
            <Field labelKey="ads_console_sec_period">
              {(() => {
                const p = formatAdsConsolePeriod(row.startAt, row.endAt);
                return `${p.start ?? "—"} ~ ${p.end ?? t(k("ads_console_period_open"))} (PHT)`;
              })()}
            </Field>
            <Field labelKey="ads_console_sec_money">
              {row.currency === "free" ? (
                t(k("ads_console_money_free"))
              ) : (
                <div className="space-y-1">
                  <div>
                    {t(k("ads_console_money_pay"), { amount: formatAdsConsoleMoney(row.currency, row.payAmount, lang) ?? "—" })} ·{" "}
                    {t(adsConsolePayStatusKey(row.payStatus), {
                      amount: formatAdsConsoleMoney(row.currency, row.refundAmount, lang) ?? "—",
                    })}
                  </div>
                  {row.refundAmount != null ? (
                    <div>{t(k("ads_console_money_refund"), { amount: formatAdsConsoleMoney(row.currency, row.refundAmount, lang) ?? "—" })}</div>
                  ) : null}
                  {(item.money ?? []).length ? (
                    <ul className="text-[13px] text-sam-muted" data-ads-console-money-log="1">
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
                          · {formatAdsConsoleMoney("point", Math.abs(m.amount), lang)}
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
                : t(k("ads_console_reports_value"), { n: formatAdminNumber(item.reportCount) })}
            </Field>
            <Field labelKey="ads_console_sec_history">
              {(item.history ?? []).length ? (
                <ul className="space-y-1 text-[13px]" data-ads-console-history="1">
                  {(item.history ?? []).map((h, i) => (
                    <li key={`${h.at}:${i}`}>
                      {formatAdminManilaDateTime(h.at)} · {h.action}
                      {h.reason ? ` · ${h.reason}` : ""}
                    </li>
                  ))}
                </ul>
              ) : (
                <span className="text-sam-muted">{t(k("ads_console_history_empty"))}</span>
              )}
            </Field>
          </AdminCard>

          <div className="flex items-center gap-2">
            <AdminToneBadge tone={adsConsoleStatusTone(row.status)}>{t(adsConsoleStatusKey(row.status))}</AdminToneBadge>
            <AdminActionLink href="/admin/advertising/ads" size="sm" variant="ghost">
              {t(k("ads_console_back_to_list"))}
            </AdminActionLink>
          </div>


        </>
      ) : null}
    </div>
  );
}
