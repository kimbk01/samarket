"use client";

/**
 * 피드·글쓰기 설정 — 금칙어·글자 수·도배 + 관심이웃 필터(F2) + 새 글쓰기 편집기(F7) (정보 공유 6단계 · 설계 §5-4).
 * 커뮤니티 운영 설정 (설계 §C-22). 불러오기 실패 = 오류 상태(무한 로딩 없음) · 바뀐 항목만 보내 현재값과 병합(C-29) ·
 * 「설정 저장」 L1 (변경 항목 요약) · expectedUpdatedAt CAS (409 → 최신값 다시 불러오기) · 결과 배너(alert 없음).
 */
import { formatAdminDecimal } from "@/lib/admin/ui-standard/admin-format";
import { adminOperatorErrorMessage } from "@/lib/admin/operator-ux/operator-labels";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { MessageKey } from "@/lib/i18n/messages";
import { AdminCard } from "@/components/admin/AdminCard";
import { AdminErrorState, AdminLoadingState, AdminResultBanner } from "@/components/admin/ui/AdminStateViews";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import type { CommunityFeedOps } from "@/lib/community-feed/community-ops-settings";
import { BASELINE_BANNED_TERMS } from "@/lib/community-feed/banned-word-match";
import { useAdminMe } from "@/hooks/useAdminMe";
import { communityAreaAllowed } from "@/lib/admin/community-admin/community-admin-permissions";
import { infoShareAppCacheBanner } from "@/lib/admin/community-admin/info-share-app-cache-banner";
import type { CommunityWriteEditorRollout } from "@/lib/philife/write-editor/write-editor-flag";

/** `tone: "warning"` = 409(다른 관리자 선처리) 노란 배너 (정보 공유 설계 §4-5 E9) */
type Banner = { ok: true; message: string; tone?: "warning" } | { ok: false; code: string; message?: string } | null;
type NumKey = Exclude<keyof CommunityFeedOps, "banned_words" | "write_editor_rollout">;
/** 「관심이웃만 보기」 = 다른 설정 행(`philife_neighborhood_section`) — 같은 「설정 저장」·변경 요약에 묶는다 (F2) */
type ChangeKey = keyof CommunityFeedOps | "show_neighbor_only_filter";
type NeighborState = { saved: boolean; value: boolean; updatedAt: string | null };

const EDITOR_OPTIONS: readonly CommunityWriteEditorRollout[] = ["off", "admin", "on"];
const EDITOR_LABEL: Record<CommunityWriteEditorRollout, MessageKey> = {
  off: "admin_info_share_p_editor_off",
  admin: "admin_info_share_p_editor_admin",
  on: "admin_info_share_p_editor_on",
};

const FIELD_LABEL: Record<ChangeKey, MessageKey> = {
  banned_words: "admin_community_settings_field_banned_words",
  max_title_length: "admin_community_settings_field_max_title_length",
  max_content_length: "admin_community_settings_field_max_content_length",
  max_comment_length: "admin_community_settings_field_max_comment_length",
  max_posts_per_day: "admin_community_settings_field_max_posts_per_day",
  min_comment_interval_sec: "admin_community_settings_field_min_comment_interval_sec",
  write_editor_rollout: "admin_info_share_p_field_editor",
  show_neighbor_only_filter: "admin_info_share_p_field_neighbor_filter",
};

const NEIGHBOR_API = "/api/admin/community/philife-neighborhood-section";

const STALE: MessageKey = "admin_info_share_c_stale_reloaded";

function parseWords(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim().toLowerCase())
    .filter(Boolean);
}

function settingsErrorText(code: string, tr: (key: MessageKey) => string): string {
  if (code === "no_fields") return tr("admin_community_settings_err_no_fields");
  if (code === "admin_settings_table_missing") return tr("admin_community_settings_err_store_missing");
  if (code === "forbidden" || code === "forbidden_permission") return tr("admin_community_settings_err_forbidden");
  if (code === "network_error") return adminOperatorErrorMessage(code, true);
  return tr("admin_community_settings_err_save_failed");
}

export function AdminCommunityFeedSettingsPage() {
  const { t: tr, language } = useI18n();
  const ko = language !== "en";
  // 권한 로딩 중·권한 없음 = 버튼 비활성 (정보 공유 설계 §4-5 E3 · 접근 표 `/admin/community` = community("content"))
  const { isSuperAdmin, permissions, loading: meLoading } = useAdminMe();
  const canContent = !meLoading && communityAreaAllowed(permissions, "content", isSuperAdmin);
  const noPermTitle = canContent ? undefined : tr("admin_info_share_c_no_perm_content");
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<{ code: string; status: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<CommunityFeedOps | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [ops, setOps] = useState<CommunityFeedOps | null>(null);
  const [bannedText, setBannedText] = useState("");
  const [neighbor, setNeighbor] = useState<NeighborState | null>(null);
  const [banner, setBanner] = useState<Banner>(null);
  /** 일부 저장 때 실패한 쪽 사유 줄 — 배너 하나 아래 덧붙인다 */
  const [bannerExtra, setBannerExtra] = useState<string[]>([]);

  const apply = useCallback((s: CommunityFeedOps, at: string | null) => {
    setSaved(s);
    setOps(s);
    setBannedText(s.banned_words.join("\n"));
    setUpdatedAt(at);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadErr(null);
    try {
      const [res, resN] = await Promise.all([
        fetch("/api/admin/community/settings", { credentials: "include", cache: "no-store" }),
        fetch(NEIGHBOR_API, { credentials: "include", cache: "no-store" }),
      ]);
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; settings?: CommunityFeedOps; updatedAt?: string | null; error?: string };
      const jn = (await resN.json().catch(() => ({}))) as {
        ok?: boolean;
        show_neighbor_only_filter?: boolean;
        updatedAt?: string | null;
        error?: string;
      };
      if (!res.ok || !j.ok || !j.settings) {
        setLoadErr({ code: j.error ?? "load_failed", status: res.status });
      } else if (!resN.ok || !jn.ok) {
        setLoadErr({ code: jn.error ?? "load_failed", status: resN.status });
      } else {
        apply(j.settings, j.updatedAt ?? null);
        const v = jn.show_neighbor_only_filter !== false;
        setNeighbor({ saved: v, value: v, updatedAt: jn.updatedAt ?? null });
      }
    } catch {
      setLoadErr({ code: "network_error", status: 0 });
    } finally {
      setLoading(false);
    }
  }, [apply]);

  useEffect(() => {
    void load();
  }, [load]);

  const changed = useMemo(() => {
    if (!ops || !saved) return [] as ChangeKey[];
    const out: ChangeKey[] = [];
    if (JSON.stringify(parseWords(bannedText)) !== JSON.stringify(saved.banned_words)) out.push("banned_words");
    for (const k of Object.keys(FIELD_LABEL) as ChangeKey[]) {
      if (k === "banned_words" || k === "show_neighbor_only_filter") continue;
      if (ops[k] !== saved[k]) out.push(k);
    }
    if (neighbor && neighbor.value !== neighbor.saved) out.push("show_neighbor_only_filter");
    return out;
  }, [ops, saved, bannedText, neighbor]);

  const onOff = (v: boolean) => tr(v ? "admin_info_share_p_value_on" : "admin_info_share_p_value_off");

  async function onSave(e: React.FormEvent) {
    e.preventDefault();
    if (!ops || !saved || changed.length === 0) return;
    const words = parseWords(bannedText);
    const summary = changed
      .map((k) => {
        if (k === "banned_words") {
          return tr("admin_community_settings_banned_change", { from: saved.banned_words.length, to: words.length });
        }
        if (k === "write_editor_rollout") {
          return `${tr(FIELD_LABEL[k])}: ${tr(EDITOR_LABEL[saved.write_editor_rollout])} → ${tr(EDITOR_LABEL[ops.write_editor_rollout])}`;
        }
        if (k === "show_neighbor_only_filter") {
          return `${tr(FIELD_LABEL[k])}: ${onOff(neighbor?.saved ?? true)} → ${onOff(neighbor?.value ?? true)}`;
        }
        return `${tr(FIELD_LABEL[k])}: ${formatAdminDecimal(saved[k as NumKey])} → ${formatAdminDecimal(ops[k as NumKey])}`;
      })
      .join("\n");
    const confirmed = await confirmAdminAction({
      level: adminActionLevel("save"),
      ko,
      title: tr("admin_community_settings_confirm_title"),
      description: tr("admin_community_settings_confirm_desc", { summary }),
      confirmLabel: tr("admin_community_settings_save_btn"),
    });
    if (!confirmed.ok) return;
    const opsKeys = changed.filter((k): k is keyof CommunityFeedOps => k !== "show_neighbor_only_filter");
    const neighborChanged = changed.includes("show_neighbor_only_filter");
    /**
     * 두 설정 행(운영 설정 · 관심이웃 필터)을 각각 저장한다 — 한쪽이 실패(409 포함)해도 다른 쪽은 시도하고,
     * 결과는 배너 하나에 「일부만 저장 n/m · 저장된 것 · 실패 사유」로 보인 뒤 최신값을 다시 불러온다 (재감사 2026-12-03).
     */
    type PartResult = { part: MessageKey; ok: true; appCache: unknown } | { part: MessageKey; ok: false; stale: boolean; reason: string };
    const results: PartResult[] = [];
    setSaving(true);
    try {
      if (opsKeys.length > 0) {
        const patch: Record<string, unknown> = { expectedUpdatedAt: updatedAt };
        for (const k of opsKeys) patch[k] = k === "banned_words" ? words : ops[k];
        const res = await fetch("/api/admin/community/settings", {
          method: "PUT",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        });
        const j = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          settings?: CommunityFeedOps;
          updatedAt?: string | null;
          app_cache?: unknown;
        };
        if (res.ok && j.ok) {
          if (j.settings) apply(j.settings, j.updatedAt ?? null);
          results.push({ part: "admin_info_share_p_part_ops", ok: true, appCache: j.app_cache });
        } else {
          const stale = res.status === 409;
          results.push({
            part: "admin_info_share_p_part_ops",
            ok: false,
            stale,
            reason: stale ? tr(STALE) : settingsErrorText(j.error ?? "", tr),
          });
        }
      }
      if (neighborChanged && neighbor) {
        const res = await fetch(NEIGHBOR_API, {
          method: "PATCH",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ show_neighbor_only_filter: neighbor.value, expectedUpdatedAt: neighbor.updatedAt }),
        });
        const j = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          show_neighbor_only_filter?: boolean;
          updatedAt?: string | null;
          app_cache?: unknown;
        };
        if (res.ok && j.ok) {
          const v = j.show_neighbor_only_filter !== false;
          setNeighbor({ saved: v, value: v, updatedAt: j.updatedAt ?? null });
          results.push({ part: "admin_info_share_p_section_filter", ok: true, appCache: j.app_cache });
        } else {
          const stale = res.status === 409;
          results.push({
            part: "admin_info_share_p_section_filter",
            ok: false,
            stale,
            reason: stale ? tr(STALE) : settingsErrorText(j.error ?? "", tr),
          });
        }
      }
    } catch {
      results.push({ part: "admin_info_share_p_part_ops", ok: false, stale: false, reason: settingsErrorText("network_error", tr) });
    } finally {
      setSaving(false);
    }
    const done = results.filter((r): r is Extract<PartResult, { ok: true }> => r.ok);
    const failed = results.filter((r): r is Extract<PartResult, { ok: false }> => !r.ok);
    const failLines = failed.map((r) => tr("admin_info_share_p_part_failed", { part: tr(r.part), reason: r.reason }));
    if (failed.length === 0) {
      setBannerExtra([]);
      const allCleared = done.length > 0 && done.every((r) => r.appCache === "cleared");
      setBanner(
        infoShareAppCacheBanner(tr("admin_community_settings_saved", { n: changed.length }), allCleared ? "cleared" : "failed", tr)
      );
      return;
    }
    if (done.length === 0) {
      setBannerExtra([]);
      setBanner(
        failed.every((r) => r.stale)
          ? { ok: true, tone: "warning", message: tr(STALE) }
          : { ok: false, code: "save_failed", message: failLines.join(" · ") }
      );
    } else {
      setBannerExtra(failLines);
      setBanner({
        ok: true,
        tone: "warning",
        message: tr("admin_info_share_p_partial_saved", {
          n: done.length,
          m: results.length,
          saved: done.map((r) => tr(r.part)).join(", "),
        }),
      });
    }
    // 실패한 쪽은 최신값으로 다시 불러온다 (저장된 쪽도 서버 값으로 맞춤)
    await load();
  }

  const header = (
    <header>
      <Link href="/admin/community" className="text-[13px] font-medium text-sam-muted hover:underline">
        {tr("admin_community_feed_settings_back")}
      </Link>
      <h1 className="sam-text-page-title mt-1 font-semibold text-sam-fg">{tr("admin_feed_settings_page_title")}</h1>
      <p className="mt-1 sam-text-body text-sam-muted">{tr("admin_community_feed_settings_desc")}</p>
    </header>
  );

  if (loading) {
    return (
      <div className="space-y-4" data-aro-ops-ux-001-w3="1" data-admin-mgmt-proof="community-settings">
        {header}
        <div data-admin-mgmt-state="LOADING">
          <AdminLoadingState ko={ko} />
        </div>
      </div>
    );
  }
  if (loadErr || !ops) {
    return (
      <div className="space-y-4" data-aro-ops-ux-001-w3="1" data-admin-mgmt-proof="community-settings">
        {header}
        <div data-admin-mgmt-state="ERROR">
          <AdminErrorState ko={ko} code={loadErr?.code ?? "load_failed"} httpStatus={loadErr?.status} onRetry={() => void load()} />
        </div>
      </div>
    );
  }

  const num = (k: NumKey, min: number, max: number, fallback: number) => (
    <label className="flex flex-col gap-1">
      <span className="text-sam-muted">{tr(FIELD_LABEL[k])}</span>
      <input
        type="number"
        className="rounded-ui-rect border border-sam-border bg-sam-surface px-2.5 py-1.5 text-sam-fg"
        min={min}
        max={max}
        value={ops[k]}
        onChange={(e) => setOps({ ...ops, [k]: Number(e.target.value) || fallback })}
      />
    </label>
  );

  return (
    <div className="space-y-4" data-aro-ops-ux-001-w3="1" data-admin-mgmt-proof="community-settings">
      {header}
      <AdminResultBanner
        ko={ko}
        result={banner}
        extra={bannerExtra}
        onClose={() => {
          setBanner(null);
          setBannerExtra([]);
        }}
      />
      <form onSubmit={onSave} className="space-y-4">
        <AdminCard titleKey="admin_community_feed_settings_section_content">
          <div className="max-w-xl space-y-4 text-[13px]">
            <label className="flex flex-col gap-1">
              <span className="font-medium text-sam-fg">{tr("admin_feed_settings_banned_label")}</span>
              <textarea
                className="min-h-[120px] rounded-ui-rect border border-sam-border bg-sam-surface px-2.5 py-2 text-sam-fg"
                value={bannedText}
                onChange={(e) => setBannedText(e.target.value)}
                placeholder={tr("admin_feed_settings_banned_placeholder")}
              />
              <span className="sam-text-xxs text-sam-muted">
                {tr("admin_community_feed_settings_banned_count", { n: parseWords(bannedText).length })}
              </span>
              <span className="sam-text-xxs text-sam-muted">
                {tr("admin_community_feed_settings_banned_baseline_note", { n: BASELINE_BANNED_TERMS.length })}
              </span>
            </label>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {num("max_title_length", 1, 500, 1)}
              {num("max_content_length", 100, 100000, 100)}
              {num("max_comment_length", 50, 20000, 50)}
            </div>
          </div>
        </AdminCard>

        <AdminCard titleKey="admin_community_feed_settings_section_write">
          <div className="max-w-xl space-y-2 text-[13px]">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {num("max_posts_per_day", 0, 500, 0)}
              {num("min_comment_interval_sec", 0, 86400, 0)}
            </div>
            <p className="sam-text-xxs text-sam-muted">{tr("admin_community_feed_settings_zero_unlimited")}</p>
            <p className="sam-text-xxs text-sam-muted">{tr("admin_info_share_p_ops_delay_note")}</p>
          </div>
        </AdminCard>

        {/* 관심이웃 필터 — 앱 피드 「관심이웃 글만 보기」 띠 켜기·끄기 (정보 공유 6단계 F2) */}
        <AdminCard titleKey="admin_info_share_p_section_filter">
          <div className="max-w-xl space-y-1 text-[13px]">
            <label className="flex cursor-pointer items-center gap-2 text-sam-fg">
              <input
                type="checkbox"
                checked={neighbor?.value ?? true}
                disabled={!neighbor}
                onChange={(e) => neighbor && setNeighbor({ ...neighbor, value: e.target.checked })}
                data-info-share-neighbor-filter="1"
              />
              {tr("admin_info_share_p_neighbor_filter_label")}
            </label>
            <p className="sam-text-xxs text-sam-muted">{tr("admin_info_share_p_neighbor_filter_hint")}</p>
          </div>
        </AdminCard>

        {/* 편집기 — 새 글쓰기 편집기 스위치 (정보 공유 6단계 F7 · env off·on 이 우선) */}
        <AdminCard titleKey="admin_info_share_p_section_editor">
          <div className="max-w-xl space-y-1 text-[13px]">
            <label className="flex flex-col gap-1">
              <span className="text-sam-muted">{tr("admin_info_share_p_field_editor")}</span>
              <select
                className="rounded-ui-rect border border-sam-border bg-sam-surface px-2.5 py-1.5 text-sam-fg"
                value={ops.write_editor_rollout}
                onChange={(e) =>
                  setOps({
                    ...ops,
                    write_editor_rollout: EDITOR_OPTIONS.find((o) => o === e.target.value) ?? ops.write_editor_rollout,
                  })
                }
                data-info-share-editor-rollout="1"
              >
                {EDITOR_OPTIONS.map((o) => (
                  <option key={o} value={o}>
                    {tr(EDITOR_LABEL[o])}
                  </option>
                ))}
              </select>
            </label>
            <p className="sam-text-xxs text-sam-muted">{tr("admin_info_share_p_editor_override_note")}</p>
          </div>
        </AdminCard>

        <div className="sticky bottom-0 z-10 flex items-center justify-between gap-2 border-t border-sam-border bg-sam-surface py-2">
          <AdminActionButton
            variant="neutral"
            disabled={saving || changed.length === 0}
            onClick={() => {
              if (saved) apply(saved, updatedAt);
              if (neighbor) setNeighbor({ ...neighbor, value: neighbor.saved });
            }}
          >
            {tr("admin_community_feed_settings_cancel")}
          </AdminActionButton>
          <span className="text-[12px] text-sam-muted">
            {changed.length > 0 ? tr("admin_community_settings_changed_list", { n: changed.length, list: changed.map((k) => tr(FIELD_LABEL[k])).join(", ") }) : tr("admin_community_settings_no_change")}
          </span>
          <AdminActionButton type="submit" variant="primary" disabled={saving || !canContent || changed.length === 0} title={noPermTitle}>
            {saving ? tr("admin_community_settings_processing") : tr("admin_community_settings_save_btn")}
          </AdminActionButton>
        </div>
      </form>
    </div>
  );
}
