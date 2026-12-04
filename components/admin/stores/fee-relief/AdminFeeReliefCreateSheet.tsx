"use client";

/**
 * 감면 만들기 시트 → 미리보기(겹침 반영 실제 결과 · DB `admin_fee_relief_preview`) → 확인 대화상자 → [감면 시작].
 * 시안 B (docs/audit/delivery-fee-relief-mockup-2026-11-30.html). 기간 = 이 기간에 조리를 시작한 주문.
 */
import { pickByLanguage } from "@/lib/i18n/pick-by-language";
import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminFormSheet, AdminFormSheetSaveBar } from "@/components/admin/AdminFormSheet";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import { DibayDialog } from "@/components/ui/dibay-overlay";
import {
  feeReliefName,
  formatReliefEndInclusive,
  formatReliefStart,
  formatReliefWindow,
  manilaDayStartIso,
  manilaEndDayToExclusiveIso,
  validateFeeReliefDraft,
  type FeeReliefDraft,
  type FeeReliefKind,
  type FeeReliefPreview,
  type FeeReliefScope,
} from "@/lib/stores/fee-relief/fee-relief-contract";
import {
  reliefKindLabel,
  reliefScopeLabel,
  type ReliefCategoryOption,
  type ReliefTopicOption,
} from "./fee-relief-ui";
import { adminFeeReliefErrorKey } from "./admin-fee-relief-error";
import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";

const inputCls = "w-full rounded-ui-rect border border-sam-border bg-sam-surface px-2.5 py-2 text-sm text-sam-fg";
const labelCls = "mb-1 block sam-text-helper font-semibold text-sam-fg";

type StoreHit = { id: string; name: string; categoryName: string | null };

function pctRange(min: number | null, max: number | null): string {
  if (min == null && max == null) return "—";
  if (min == null || max == null || min === max) return `${min ?? max}%`;
  return `${min}~${max}%`;
}

function todayManilaDay(): string {
  return formatReliefStart(new Date().toISOString()).slice(0, 10);
}

export function AdminFeeReliefCreateSheet({
  categories,
  topics,
  onClose,
  onCreated,
}: {
  categories: readonly ReliefCategoryOption[];
  topics: readonly ReliefTopicOption[];
  onClose: () => void;
  onCreated: () => void;
}) {
  const { t, language } = useI18n();
  const lang = language;
  const today = useMemo(() => todayManilaDay(), []);
  const [nameKo, setNameKo] = useState("");
  const [nameEn, setNameEn] = useState("");
  const [kind, setKind] = useState<FeeReliefKind>("free");
  const [rate, setRate] = useState("");
  const [scope, setScope] = useState<FeeReliefScope>("all");
  const [categoryId, setCategoryId] = useState("");
  const [topicId, setTopicId] = useState("");
  const [stores, setStores] = useState<StoreHit[]>([]);
  const [startDay, setStartDay] = useState(today);
  const [endDay, setEndDay] = useState("");
  const [reason, setReason] = useState("");
  const [launchPromise, setLaunchPromise] = useState(false);

  const [storeQuery, setStoreQuery] = useState("");
  const [storeHits, setStoreHits] = useState<StoreHit[] | null>(null);
  const [storeSearching, setStoreSearching] = useState(false);

  const [preview, setPreview] = useState<FeeReliefPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const busyRef = useRef(false);
  const previewSeq = useRef(0);

  const draft: FeeReliefDraft = useMemo(
    () => ({
      nameKo,
      nameEn,
      kind,
      reliefFeePercent: kind === "rate" && rate.trim() !== "" && Number.isFinite(Number(rate)) ? Number(rate) : null,
      scope,
      categoryId: scope === "category" ? categoryId || null : null,
      topicId: scope === "topic" ? topicId || null : null,
      storeIds: scope === "store" ? stores.map((s) => s.id) : [],
      startDay,
      endDay,
      reason,
      // 오픈 기념 약속은 전체 매장·무료일 때만 고를 수 있다 (다른 조합으로 바꾸면 자동으로 꺼진다)
      isLaunchPromise: launchPromise && scope === "all" && kind === "free",
    }),
    [categoryId, endDay, kind, launchPromise, nameEn, nameKo, rate, reason, scope, startDay, stores, topicId]
  );
  const draftError = validateFeeReliefDraft(draft);
  const startBeforeToday = Boolean(startDay) && startDay < today;
  const canNext = !draftError && !startBeforeToday && !previewLoading && preview != null;

  // 미리보기 — 초안이 맞을 때만, 입력이 멈추면 한 번 (겹침 반영 실제 결과)
  const draftKey = draftError || startBeforeToday ? "" : JSON.stringify({ ...draft, reason: "", nameKo: "", nameEn: "" });
  useEffect(() => {
    if (!draftKey) {
      setPreview(null);
      setPreviewError(null);
      return;
    }
    const seq = ++previewSeq.current;
    setPreviewLoading(true);
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const body = JSON.parse(draftKey) as FeeReliefDraft;
          const res = await fetch("/api/admin/fee-reliefs/preview", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            // 미리보기는 이름·사유를 쓰지 않지만 서버 검증을 지나도록 채워 보낸다
            body: JSON.stringify({ ...body, nameKo: "preview", nameEn: "preview", reason: "preview" }),
          });
          const json = (await res.json().catch(() => ({ ok: false, error: `http_${res.status}` }))) as {
            ok: boolean;
            error?: string;
            preview?: FeeReliefPreview;
          };
          if (seq !== previewSeq.current) return;
          if (!json.ok || !json.preview) {
            setPreview(null);
            setPreviewError(json.error ?? "server_error");
          } else {
            setPreview(json.preview);
            setPreviewError(null);
          }
        } catch {
          // 최종 감사 T-8: 연결 실패 = 연결 오류 문구 (「잘못된 입력」 아님)
          if (seq === previewSeq.current) setPreviewError("network_error");
        } finally {
          if (seq === previewSeq.current) setPreviewLoading(false);
        }
      })();
    }, 400);
    return () => window.clearTimeout(timer);
  }, [draftKey]);

  const searchStores = async () => {
    const q = storeQuery.trim();
    setStoreSearching(true);
    try {
      const sp = new URLSearchParams({ section: "stores", limit: "20" });
      if (q) sp.set("q", q);
      const res = await fetch(`/api/admin/store-fee-policies/overview?${sp.toString()}`, { cache: "no-store" });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        stores?: Array<{ store_id: string; store_name: string; category_name: string | null }>;
      };
      setStoreHits(
        json.ok
          ? (json.stores ?? []).map((s) => ({ id: s.store_id, name: s.store_name, categoryName: s.category_name ?? null }))
          : []
      );
    } catch {
      setStoreHits([]);
    } finally {
      setStoreSearching(false);
    }
  };

  const submit = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await fetch("/api/admin/fee-reliefs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      });
      const json = (await res.json().catch(() => ({ ok: false, error: `http_${res.status}` }))) as { ok: boolean; error?: string };
      if (!json.ok) {
        setSubmitError(json.error ?? "server_error");
        setConfirmOpen(false);
        return;
      }
      onCreated();
    } catch {
      setSubmitError("network_error");
      setConfirmOpen(false);
    } finally {
      busyRef.current = false;
      setSubmitting(false);
    }
  };

  const errText = (code: string) => t(adminFeeReliefErrorKey(code === "super_admin_only" ? "forbidden" : code));
  const startIso = manilaDayStartIso(startDay);
  const endIso = manilaEndDayToExclusiveIso(endDay);
  // 오늘 시작이면 DB 가 「지금」으로 맞춘다 — 표기도 「지금 ~ 끝」 (00:00:00 으로 보이면 지난 시간까지 감면되는 것처럼 읽힌다)
  const startsNow = startDay === today;
  const windowText =
    startIso && endIso
      ? startsNow
        ? t("admin_fee_relief_window_from_now", { end: formatReliefEndInclusive(endIso) })
        : formatReliefWindow(startIso, endIso)
      : "—";
  const zeroApplies = preview != null && preview.storeCount > 0 && preview.fullyCoveredCount >= preview.storeCount;
  // 대상 매장 전부가 이 감면으로 수수료가 줄지 않음 (수수료 0 매장 · 감면 요율 ≥ 정상 요율)
  const noEffectAll = preview != null && preview.storeCount > 0 && preview.noEffectCount >= preview.storeCount;
  const noEffectSome = preview != null && preview.noEffectCount > 0 && !noEffectAll;
  const promiseAllowed = scope === "all" && kind === "free";
  const overlapNames = preview?.overlaps.map((o) => feeReliefName(o, lang)).join(", ") ?? "";
  const scopeText = reliefScopeLabel(
    t,
    { scope, categoryId: categoryId || null, topicId: topicId || null, storeIds: stores.map((s) => s.id) },
    categories,
    topics
  );
  const kindText = reliefKindLabel(t, { kind, reliefFeePercent: draft.reliefFeePercent });

  const kindOptions: Array<{ id: FeeReliefKind; label: Parameters<typeof t>[0] }> = [
    { id: "free", label: "admin_fee_relief_kind_opt_free" },
    { id: "rate", label: "admin_fee_relief_kind_opt_rate" },
  ];
  const scopeOptions: Array<{ id: FeeReliefScope; label: Parameters<typeof t>[0] }> = [
    { id: "all", label: "admin_fee_relief_scope_opt_all" },
    { id: "category", label: "admin_fee_relief_scope_opt_category" },
    { id: "topic", label: "admin_fee_relief_scope_opt_topic" },
    { id: "store", label: "admin_fee_relief_scope_opt_store" },
  ];

  return (
    <>
      <AdminFormSheet
        title={t("admin_fee_relief_create_title")}
        onClose={() => {
          if (!busyRef.current) onClose();
        }}
        dismissible={!submitting}
        maxWidthClass="max-w-2xl"
        footer={
          <AdminFormSheetSaveBar
            onCancel={onClose}
            cancelLabel={t("admin_fee_relief_close")}
            saving={submitting}
            saveDisabled={!canNext}
            saveLabel={t("admin_fee_relief_next")}
            onSave={() => setConfirmOpen(true)}
          />
        }
      >
        <div className="space-y-3" data-fee-relief-create="1">
          <div>
            <span className={labelCls}>{t("admin_fee_relief_f_name")}</span>
            <div className="grid gap-2 sm:grid-cols-2">
              <input className={inputCls} value={nameKo} maxLength={60} placeholder={t("admin_fee_relief_f_name_ko")} aria-label={t("admin_fee_relief_f_name_ko")} onChange={(e) => setNameKo(e.target.value)} />
              <input className={inputCls} value={nameEn} maxLength={60} placeholder={t("admin_fee_relief_f_name_en")} aria-label={t("admin_fee_relief_f_name_en")} onChange={(e) => setNameEn(e.target.value)} />
            </div>
          </div>

          <div>
            <span className={labelCls}>{t("admin_fee_relief_f_kind")}</span>
            <div className="flex flex-wrap gap-1.5">
              {kindOptions.map((o) => (
                <AdminChipButton key={o.id} selected={kind === o.id} onClick={() => setKind(o.id)}>
                  {t(o.label)}
                </AdminChipButton>
              ))}
            </div>
          </div>

          {kind === "rate" ? (
            <label className="block">
              <span className={labelCls}>{t("admin_fee_relief_f_rate")}</span>
              <input className={`${inputCls} max-w-[10rem]`} type="number" inputMode="decimal" min={0} max={99.99} step="0.01" value={rate} onChange={(e) => setRate(e.target.value)} />
            </label>
          ) : null}

          <div>
            <span className={labelCls}>{t("admin_fee_relief_f_scope")}</span>
            <div className="flex flex-wrap gap-1.5">
              {scopeOptions.map((o) => (
                <AdminChipButton key={o.id} selected={scope === o.id} onClick={() => setScope(o.id)}>
                  {t(o.label)}
                </AdminChipButton>
              ))}
            </div>
            {scope === "category" ? (
              <select className={`${inputCls} mt-2`} value={categoryId} aria-label={t("admin_fee_relief_pick_category")} onChange={(e) => setCategoryId(e.target.value)}>
                <option value="">{t("admin_fee_relief_pick_category")}</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            ) : null}
            {scope === "topic" ? (
              <select className={`${inputCls} mt-2`} value={topicId} aria-label={t("admin_fee_relief_pick_topic")} onChange={(e) => setTopicId(e.target.value)}>
                <option value="">{t("admin_fee_relief_pick_topic")}</option>
                {topics.map((tp) => {
                  const cat = categories.find((c) => c.id === tp.categoryId)?.name;
                  return (
                    <option key={tp.id} value={tp.id}>
                      {cat ? `${cat} › ${tp.name}` : tp.name}
                    </option>
                  );
                })}
              </select>
            ) : null}
            {scope === "store" ? (
              <div className="mt-2 space-y-2">
                <div className="flex gap-2">
                  <input
                    className={inputCls}
                    value={storeQuery}
                    placeholder={t("admin_fee_relief_store_search_ph")}
                    aria-label={t("admin_fee_relief_store_search_ph")}
                    onChange={(e) => setStoreQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void searchStores();
                      }
                    }}
                  />
                  <AdminActionButton variant="secondary" disabled={storeSearching} onClick={() => void searchStores()}>
                    {t("admin_fee_relief_store_search_cta")}
                  </AdminActionButton>
                </div>
                {storeHits ? (
                  storeHits.length === 0 ? (
                    <p className="sam-text-helper text-sam-muted">{t("admin_fee_relief_store_none")}</p>
                  ) : (
                    <ul className="max-h-48 divide-y divide-sam-border-soft overflow-y-auto rounded-ui-rect border border-sam-border">
                      {storeHits.map((s) => {
                        const on = stores.some((x) => x.id === s.id);
                        return (
                          <li key={s.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-sm">
                            <span className="min-w-0 truncate">
                              {s.name}
                              {s.categoryName ? <span className="ml-1 sam-text-xxs text-sam-muted">{s.categoryName}</span> : null}
                            </span>
                            <AdminActionButton
                              variant="ghost"
                              size="sm"
                              onClick={() => setStores((prev) => (on ? prev.filter((x) => x.id !== s.id) : [...prev, s]))}
                            >
                              {on ? t("admin_fee_relief_store_remove") : t("admin_fee_relief_store_add")}
                            </AdminActionButton>
                          </li>
                        );
                      })}
                    </ul>
                  )
                ) : null}
                <p className="sam-text-helper text-sam-fg">{t("admin_fee_relief_store_selected", { n: stores.length })}</p>
                {stores.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {stores.map((s) => (
                      <AdminChipButton key={s.id} selected onClick={() => setStores((prev) => prev.filter((x) => x.id !== s.id))} aria-label={`${t("admin_fee_relief_store_remove")} ${s.name}`}>
                        {s.name} ×
                      </AdminChipButton>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          {promiseAllowed ? (
            <label className="flex items-start gap-2" data-fee-relief-promise="1">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-[var(--sam-primary)]"
                checked={launchPromise}
                onChange={(e) => setLaunchPromise(e.target.checked)}
              />
              <span>
                <span className="block sam-text-helper font-semibold text-sam-fg">{t("admin_fee_relief_f_launch_promise")}</span>
                <span className="block sam-text-xxs text-sam-muted">{t("admin_fee_relief_f_launch_promise_help")}</span>
              </span>
            </label>
          ) : null}

          <div>
            <span className={labelCls}>{t("admin_fee_relief_f_window")}</span>
            <div className="flex flex-wrap items-center gap-2">
              <input className={`${inputCls} w-auto`} type="date" min={today} value={startDay} aria-label={t("admin_fee_relief_f_start_suffix")} onChange={(e) => setStartDay(e.target.value)} />
              <span className="sam-text-helper text-sam-muted">{t("admin_fee_relief_f_start_suffix")} ~</span>
              <input className={`${inputCls} w-auto`} type="date" min={startDay || today} value={endDay} aria-label={t("admin_fee_relief_f_end_suffix")} onChange={(e) => setEndDay(e.target.value)} />
              <span className="sam-text-helper text-sam-muted">{t("admin_fee_relief_f_end_suffix")}</span>
            </div>
            {startBeforeToday ? <p className="mt-1 sam-text-helper text-sam-danger">{t("fee_relief_err_start_in_past")}</p> : null}
            {startIso && endIso ? (
              <p className="mt-1 sam-text-xxs text-sam-muted">{t("fee_relief_card_window", { window: windowText })}</p>
            ) : null}
          </div>

          <label className="block">
            <span className={labelCls}>{t("admin_fee_relief_f_reason")}</span>
            <input className={inputCls} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
          </label>

          <div className="rounded-ui-rect border border-sam-border" data-fee-relief-preview="1">
            <p className="border-b border-sam-border-soft bg-sam-app px-3 py-2 sam-text-helper font-semibold text-sam-fg">
              {t("admin_fee_relief_preview_title")}
            </p>
            {draftError || startBeforeToday ? (
              <p className="px-3 py-3 sam-text-helper text-sam-muted">
                {t("admin_fee_relief_preview_need")}
                {draftError && draftError !== "invalid_input" ? ` · ${t(adminFeeReliefErrorKey(draftError))}` : ""}
              </p>
            ) : previewLoading && !preview ? (
              <p className="px-3 py-3 sam-text-helper text-sam-muted">{t("admin_fee_relief_preview_loading")}</p>
            ) : previewError ? (
              <p className="px-3 py-3 sam-text-helper text-sam-danger">{errText(previewError)}</p>
            ) : preview ? (
              <div className={previewLoading ? "opacity-60" : undefined}>
                <AdminManagementTableViewport frame="none">
                  <table className="w-full min-w-[520px] text-left sam-text-body-secondary">
                    <thead className="text-sam-muted">
                      <tr>
                        <th className="px-3 py-1.5">{t("admin_fee_relief_preview_th_category")}</th>
                        <th className="px-3 py-1.5 text-right">{t("admin_fee_relief_preview_th_stores")}</th>
                        <th className="px-3 py-1.5 text-right">{t("admin_fee_relief_preview_th_normal")}</th>
                        <th className="px-3 py-1.5 text-right">{t("admin_fee_relief_preview_th_applied")}</th>
                        <th className="px-3 py-1.5 text-right">{t("admin_fee_relief_preview_th_covered")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.byCategory.map((c, i) => (
                        <tr key={`${c.categoryName ?? ""}-${i}`} className="border-t border-sam-border-soft">
                          <td className="px-3 py-1.5">
                            {pickByLanguage(lang, c.categoryName || c.categoryNameEn, c.categoryNameEn || c.categoryName) ?? t("admin_fee_relief_category_none")}
                          </td>
                          <td className="px-3 py-1.5 text-right tabular-nums">{c.storeCount}</td>
                          <td className="px-3 py-1.5 text-right tabular-nums">{pctRange(c.normalPctMin, c.normalPctMax)}</td>
                          <td className="px-3 py-1.5 text-right font-semibold tabular-nums">{pctRange(c.appliedPctMin, c.appliedPctMax)}</td>
                          <td className="px-3 py-1.5 text-right tabular-nums">
                            {t("admin_fee_relief_preview_covered_cell", { full: c.fullyCoveredCount, part: c.partlyCoveredCount })}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </AdminManagementTableViewport>
                <p className="border-t border-sam-border-soft px-3 py-2 sam-text-xxs text-sam-muted">
                  {t("admin_fee_relief_preview_total", {
                    n: preview.storeCount,
                    full: preview.fullyCoveredCount,
                    part: preview.partlyCoveredCount,
                  })}
                </p>
              </div>
            ) : null}
          </div>

          {preview && preview.overlaps.length > 0 ? (
            <p className="rounded-ui-rect bg-sam-warning-soft px-3 py-2 sam-text-helper text-sam-fg">
              {t("admin_fee_relief_overlap_warn", { names: overlapNames })}
            </p>
          ) : null}
          {zeroApplies ? (
            <p className="rounded-ui-rect bg-sam-warning-soft px-3 py-2 sam-text-helper font-semibold text-sam-fg" role="alert" data-fee-relief-zero="1">
              {t("admin_fee_relief_zero_warn")}
            </p>
          ) : null}
          {noEffectAll ? (
            <p className="rounded-ui-rect bg-sam-warning-soft px-3 py-2 sam-text-helper font-semibold text-sam-fg" role="alert" data-fee-relief-no-effect="1">
              {t("admin_fee_relief_no_effect_all")}
            </p>
          ) : noEffectSome ? (
            <p className="rounded-ui-rect bg-sam-warning-soft px-3 py-2 sam-text-helper text-sam-fg" data-fee-relief-no-effect="1">
              {t("admin_fee_relief_no_effect_some", { n: preview?.noEffectCount ?? 0 })}
            </p>
          ) : null}
          {submitError ? (
            <p className="rounded-ui-rect bg-sam-danger-soft px-3 py-2 sam-text-helper text-sam-danger" role="alert">
              {errText(submitError)}
            </p>
          ) : null}
        </div>
      </AdminFormSheet>

      <DibayDialog
        open={confirmOpen}
        onClose={() => {
          if (!busyRef.current) setConfirmOpen(false);
        }}
        dismissible={!submitting}
        title={t("admin_fee_relief_confirm_title")}
        actions={[
          { key: "back", label: t("admin_fee_relief_back"), roleTone: "secondary", onClick: () => setConfirmOpen(false), disabled: submitting },
          { key: "submit", label: t("admin_fee_relief_confirm_submit"), roleTone: "primary", onClick: () => void submit(), loading: submitting },
        ]}
      >
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-sam-fg" data-fee-relief-confirm="1">
          <li>
            <b>{pickByLanguage(lang, nameKo, nameEn)}</b> · {scopeText} · {kindText}
          </li>
          <li>{t("fee_relief_card_window", { window: windowText })}</li>
          {preview ? (
            <li>{t("admin_fee_relief_confirm_expected", { n: preview.storeCount, full: preview.fullyCoveredCount })}</li>
          ) : null}
          {zeroApplies ? <li className="font-semibold text-sam-warning">{t("admin_fee_relief_zero_warn")}</li> : null}
          {noEffectAll ? <li className="font-semibold text-sam-warning">{t("admin_fee_relief_no_effect_all")}</li> : null}
          {noEffectSome ? <li>{t("admin_fee_relief_no_effect_some", { n: preview?.noEffectCount ?? 0 })}</li> : null}
          {draft.isLaunchPromise ? <li className="font-semibold">{t("admin_fee_relief_f_launch_promise_help")}</li> : null}
          <li>{t("admin_fee_relief_confirm_locked")}</li>
          <li>{t("admin_fee_relief_confirm_no_retro")}</li>
        </ul>
      </DibayDialog>
    </>
  );
}
