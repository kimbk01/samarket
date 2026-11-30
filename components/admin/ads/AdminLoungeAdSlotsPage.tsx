"use client";

/**
 * 어드민 「라운지 배너 자리」 (Owner 「권장안대로 승인, 구현해라」 2026-11-30 · 설계 slot-contract-design.html §4)
 * - 화면별(전체 · 추천 · 주제) 지금 나오는 광고 · 상한(진행 중 / 상한) · 상한 바꾸기
 * - 무작위 미리보기 3회 + 「다시 섞기」 — 고객 화면과 같은 함수(`planFeedAdRandomSlots`)
 * - 공정성: 광고별 오늘·어제 노출 · 몫 · 기대 몫 ±30% 경고
 * 순서를 사람이 정하는 기능은 두지 않는다(무작위).
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminCard } from "@/components/admin/AdminCard";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import { AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { useAdminRouteAction } from "@/components/admin/access/use-admin-route-access";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import { formatAdminNumber } from "@/lib/admin/ui-standard/admin-format";
import { feedAdAdminErrorKey } from "@/lib/ads/feed-ad-admin-error-key";
import { feedAdRandomSlotCount, planFeedAdRandomSlots } from "@/lib/ads/feed-ad-random-slots";
import type { LoungeSlotsModel, LoungeSlotSurface } from "@/lib/ads/feed-ad-lounge-slots";

const PREVIEW_COUNT = 3;

function newSeed(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return String(Date.now());
}

function percent(v: number | null): string {
  return v == null ? "—" : `${Math.round(v * 100)}%`;
}

export function AdminLoungeAdSlotsPage() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const action = useAdminRouteAction("/admin/advertising/lounge-slots");
  const [model, setModel] = useState<LoungeSlotsModel | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedKey, setSelectedKey] = useState("all");
  const [seeds, setSeeds] = useState<string[]>(() => Array.from({ length: PREVIEW_COUNT }, newSeed));
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [allDraft, setAllDraft] = useState("");
  const [topicDraft, setTopicDraft] = useState("");
  const [overrideDraft, setOverrideDraft] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch("/api/admin/feed-ads/lounge-slots", { credentials: "include" });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string } & Partial<LoungeSlotsModel>;
      if (!res.ok || !j.ok || !j.surfaces || !j.capacity) {
        setLoadError(j.error ?? "load_failed");
        return;
      }
      setModel({ surfaces: j.surfaces, capacity: j.capacity });
    } catch {
      setLoadError("network_error");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!model) return;
    setAllDraft(String(model.capacity.allBase));
    setTopicDraft(String(model.capacity.topicBase));
  }, [model]);

  const selected: LoungeSlotSurface | null = useMemo(
    () => model?.surfaces.find((s) => s.key === selectedKey) ?? model?.surfaces[0] ?? null,
    [model, selectedKey]
  );

  useEffect(() => {
    if (selected?.kind === "topic" && selected.topicSlug) {
      setOverrideDraft(selected.capacityOverridden ? String(selected.capacity) : "");
    }
  }, [selected]);

  const surfaceLabel = (s: LoungeSlotSurface) =>
    s.kind === "all"
      ? t("admin_lounge_slots_surface_all")
      : s.kind === "recommend"
        ? t("admin_lounge_slots_surface_recommend")
        : (ko ? s.topicName : s.topicNameEn || s.topicName) ?? s.topicSlug ?? "";

  const save = async (payload: { placement: string; target?: string; capacity: number | null }) => {
    if (!action.allowed) return;
    const c = await confirmAdminAction({
      level: adminActionLevel("save"),
      ko,
      title: t("admin_lounge_slots_save_title"),
      description: t("admin_lounge_slots_save_desc"),
      confirmLabel: t("common_save"),
    });
    if (!c.ok) return;
    setSaving(true);
    setErr(null);
    try {
      const res = await fetch("/api/admin/feed-ads/lounge-slots", {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string } & Partial<LoungeSlotsModel>;
      if (!res.ok || !j.ok || !j.surfaces || !j.capacity) {
        setErr(j.error === "invalid_capacity" ? t("admin_lounge_slots_err_capacity") : t(feedAdAdminErrorKey(j.error ?? "save_failed")));
        return;
      }
      setModel({ surfaces: j.surfaces, capacity: j.capacity });
    } catch {
      setErr(t(feedAdAdminErrorKey("save_failed")));
    } finally {
      setSaving(false);
    }
  };

  if (loading && !model) return <AdminLoadingState ko={ko} />;
  if (loadError || !model || !selected) {
    return <AdminErrorState ko={ko} code={loadError ?? "load_failed"} onRetry={() => void load()} />;
  }

  const slotCount = feedAdRandomSlotCount(selected.ads.length);
  const INPUT = "w-24 rounded-ui-rect border border-sam-border px-2 py-1.5 sam-text-body";

  return (
    <div className="mx-auto max-w-5xl space-y-4" data-admin-lounge-slots="1">
      <AdminPageHeader titleKey="admin_lounge_slots_title" descriptionKey="admin_lounge_slots_desc" />

      <AdminCard titleKey="admin_lounge_slots_capacity_title">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-wrap items-center gap-2 sam-text-body">
            <span className="min-w-36">{t("admin_lounge_slots_capacity_all")}</span>
            <input className={INPUT} inputMode="numeric" value={allDraft} onChange={(e) => setAllDraft(e.target.value)} />
            <AdminActionButton
              size="sm"
              disabled={saving || !action.allowed}
              onClick={() => void save({ placement: "COMMUNITY_HOME", capacity: Number(allDraft) })}
            >
              {t("common_save")}
            </AdminActionButton>
          </label>
          <label className="flex flex-wrap items-center gap-2 sam-text-body">
            <span className="min-w-36">{t("admin_lounge_slots_capacity_topic")}</span>
            <input className={INPUT} inputMode="numeric" value={topicDraft} onChange={(e) => setTopicDraft(e.target.value)} />
            <AdminActionButton
              size="sm"
              disabled={saving || !action.allowed}
              onClick={() => void save({ placement: "COMMUNITY_TOPIC", capacity: Number(topicDraft) })}
            >
              {t("common_save")}
            </AdminActionButton>
          </label>
        </div>
        <p className="mt-2 sam-text-helper text-sam-muted">{t("admin_lounge_slots_capacity_hint")}</p>
        {err ? (
          <p className="mt-2 sam-text-helper text-sam-danger" role="alert">
            {err}
          </p>
        ) : null}
      </AdminCard>

      <div className="flex flex-wrap gap-2" data-admin-lounge-slots-surfaces="1">
        {model.surfaces.map((s) => (
          <AdminChipButton key={s.key} selected={s.key === selected.key} count={s.ads.length} onClick={() => setSelectedKey(s.key)}>
            {surfaceLabel(s)}
          </AdminChipButton>
        ))}
      </div>

      <AdminCard title={surfaceLabel(selected)}>
        <p className="sam-text-body text-sam-fg" data-admin-lounge-slots-usage="1">
          {t("admin_lounge_slots_usage", {
            used: formatAdminNumber(selected.used),
            capacity: formatAdminNumber(selected.capacity),
            pool: selected.poolPlacement === "COMMUNITY_HOME" ? t("admin_lounge_slots_pool_all") : t("admin_lounge_slots_pool_topic"),
          })}
        </p>
        <p className="mt-1 sam-text-helper text-sam-muted">
          {selected.kind === "topic" ? t("admin_lounge_slots_rule_topic") : t("admin_lounge_slots_rule_all")}
        </p>
        {selected.kind === "topic" && selected.topicSlug ? (
          <div className="mt-3 flex flex-wrap items-center gap-2 sam-text-body">
            <span>{t("admin_lounge_slots_override_label")}</span>
            <input
              className={INPUT}
              inputMode="numeric"
              placeholder={String(model.capacity.topicBase)}
              value={overrideDraft}
              onChange={(e) => setOverrideDraft(e.target.value)}
            />
            <AdminActionButton
              size="sm"
              disabled={saving || !action.allowed || !overrideDraft.trim()}
              onClick={() =>
                void save({ placement: "COMMUNITY_TOPIC", target: selected.topicSlug!, capacity: Number(overrideDraft) })
              }
            >
              {t("common_save")}
            </AdminActionButton>
            {selected.capacityOverridden ? (
              <AdminActionButton
                size="sm"
                variant="secondary"
                disabled={saving || !action.allowed}
                onClick={() => void save({ placement: "COMMUNITY_TOPIC", target: selected.topicSlug!, capacity: null })}
              >
                {t("admin_lounge_slots_override_clear")}
              </AdminActionButton>
            ) : null}
          </div>
        ) : null}

        <div className="mt-4 overflow-x-auto">
          <table className="w-full sam-text-helper" data-admin-lounge-slots-ads="1">
            <thead>
              <tr className="text-left text-sam-muted">
                <th className="py-1 pr-3">{t("admin_lounge_slots_col_ad")}</th>
                <th className="py-1 pr-3">{t("admin_lounge_slots_col_kind")}</th>
                <th className="py-1 pr-3 text-right">{t("admin_lounge_slots_col_today")}</th>
                <th className="py-1 pr-3 text-right">{t("admin_lounge_slots_col_yesterday")}</th>
                <th className="py-1 pr-3 text-right">{t("admin_lounge_slots_col_share")}</th>
              </tr>
            </thead>
            <tbody>
              {selected.ads.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-3 text-sam-muted">
                    {t("admin_lounge_slots_empty")}
                  </td>
                </tr>
              ) : (
                selected.ads.map((a) => (
                  <tr key={a.id} className="border-t border-sam-border-soft" data-admin-lounge-slots-ad={a.id}>
                    <td className="py-1.5 pr-3 text-sam-fg">{a.name}</td>
                    <td className="py-1.5 pr-3">
                      {a.kind === "all" ? t("admin_lounge_slots_kind_all") : t("admin_lounge_slots_kind_topic")}
                    </td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">{formatAdminNumber(a.impressionsToday)}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">{formatAdminNumber(a.impressionsYesterday)}</td>
                    <td className={`py-1.5 pr-3 text-right tabular-nums ${a.fairnessWarning ? "font-semibold text-sam-danger" : ""}`}>
                      {!selected.fairnessJudged
                        ? "—"
                        : !a.fairnessCompared
                          ? t("admin_lounge_slots_fair_new")
                          : `${percent(a.share)} / ${percent(a.expectedShare)}`}
                      {a.fairnessWarning ? ` · ${t("admin_lounge_slots_fair_warn")}` : ""}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          {!selected.fairnessJudged ? (
            <p className="mt-2 sam-text-helper text-sam-muted">{t("admin_lounge_slots_topic_note")}</p>
          ) : null}
        </div>
      </AdminCard>

      <AdminCard titleKey="admin_lounge_slots_preview_title">
        <p className="mb-2 sam-text-helper text-sam-muted">{t("admin_lounge_slots_preview_desc")}</p>
        {selected.ads.length === 0 ? (
          <p className="sam-text-helper text-sam-muted">{t("admin_lounge_slots_empty")}</p>
        ) : (
          <ol className="space-y-2" data-admin-lounge-slots-preview="1">
            {seeds.map((seed, i) => (
              <li key={seed} className="sam-text-body">
                <span className="font-semibold">{t("admin_lounge_slots_preview_n", { n: i + 1 })}</span>{" "}
                {planFeedAdRandomSlots(selected.ads, seed, slotCount)
                  .map((slot, k) => `${t("admin_lounge_slots_slot_n", { n: k + 1 })} ${slot.map((a) => a.name).join(" · ")}`)
                  .join("  /  ")}
              </li>
            ))}
          </ol>
        )}
        <AdminActionButton
          size="sm"
          variant="secondary"
          className="mt-3"
          onClick={() => setSeeds(Array.from({ length: PREVIEW_COUNT }, newSeed))}
        >
          {t("admin_lounge_slots_reshuffle")}
        </AdminActionButton>
      </AdminCard>
    </div>
  );
}
