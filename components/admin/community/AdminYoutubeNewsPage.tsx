"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { useAdminToast } from "@/components/admin/ui/AdminToastHost";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import {
  isYoutubeChannelId,
  YOUTUBE_NEWS_CHANNELS_MAX,
  YOUTUBE_NEWS_LANGS,
  YOUTUBE_NEWS_MAX_AGE_MAX,
  YOUTUBE_NEWS_MAX_AGE_MIN,
  YOUTUBE_NEWS_MAX_ITEMS_MAX,
  YOUTUBE_NEWS_MAX_ITEMS_MIN,
  youtubeThumbnailUrl,
  youtubeWatchUrl,
  type YoutubeNewsConfig,
  type YoutubeNewsItems,
  type YoutubeNewsLang,
} from "@/lib/news/youtube-news-contract";

type LoadResponse = {
  ok: boolean;
  source?: "db" | "default";
  config?: YoutubeNewsConfig;
  revision?: string | null;
  items?: YoutubeNewsItems;
  error?: string;
};

const INPUT_CLS =
  "rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2 sam-text-body text-sam-fg focus:border-sam-primary focus:outline-none";
const BOX_CLS = "rounded-ui-rect border border-sam-border bg-sam-surface p-4";
const API = "/api/admin/community/youtube-news";

function phtTime(iso: string | null | undefined): string {
  return iso ? formatAdminManilaDateTime(iso) : "";
}

function range(min: number, max: number): number[] {
  const out: number[] = [];
  for (let n = min; n <= max; n++) out.push(n);
  return out;
}

/**
 * 어드민 「유튜브 뉴스」 — 설계 §3-7.
 * 설정(`youtube_news_config`)은 이 화면만 쓰고, 받은 목록(`youtube_news_items`)은 예약 작업·「지금 다시 받기」만 쓴다.
 * 「빼기」 = 설정의 숨김 목록에 넣어 저장 → 공개 목록에서 바로 빠진다.
 */
export function AdminYoutubeNewsPage() {
  const { t: tr, language } = useI18n();
  const ko = language !== "en";
  const toast = useAdminToast();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saved, setSaved] = useState<YoutubeNewsConfig | null>(null);
  const [draft, setDraft] = useState<YoutubeNewsConfig | null>(null);
  const [revision, setRevision] = useState<string | null>(null);
  const [items, setItems] = useState<YoutubeNewsItems | null>(null);
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [newId, setNewId] = useState("");
  const [newLang, setNewLang] = useState<YoutubeNewsLang>("en");
  const [probing, setProbing] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(API, { cache: "no-store", credentials: "include" });
      const j = (await res.json()) as LoadResponse;
      if (!res.ok || !j.ok || !j.config) throw new Error(j.error ?? `http_${res.status}`);
      setSaved(j.config);
      setDraft(j.config);
      setRevision(j.revision ?? null);
      setItems(j.items ?? null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "load_failed");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const dirty = useMemo(() => JSON.stringify(saved) !== JSON.stringify(draft), [saved, draft]);

  const put = async (config: YoutubeNewsConfig): Promise<boolean> => {
    setSaving(true);
    try {
      const res = await fetch(API, {
        method: "PUT",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ config, expectedRevision: revision }),
      });
      const j = (await res.json().catch(() => ({ ok: false }))) as LoadResponse;
      if (res.status === 409) {
        toast.error(tr("admin_youtube_news_conflict"));
        return false;
      }
      if (!res.ok || !j.ok || !j.config) {
        toast.error(tr("admin_youtube_news_failed", { reason: j.error ?? `http_${res.status}` }));
        return false;
      }
      setSaved(j.config);
      setDraft(j.config);
      setRevision(j.revision ?? null);
      toast.success(tr("admin_youtube_news_saved"));
      return true;
    } catch {
      toast.error(tr("admin_youtube_news_failed", { reason: "network" }));
      return false;
    } finally {
      setSaving(false);
    }
  };

  const addChannel = async () => {
    if (!draft) return;
    const id = newId.trim();
    if (!isYoutubeChannelId(id)) {
      toast.error(tr("admin_youtube_news_channel_bad"));
      return;
    }
    if (draft.channels.some((c) => c.channelId === id)) {
      toast.error(tr("admin_youtube_news_channel_dup"));
      return;
    }
    setProbing(true);
    try {
      const res = await fetch(API, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "probe", channelId: id }),
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; name?: string };
      if (!res.ok || !j.ok || !j.name) {
        toast.error(tr("admin_youtube_news_channel_bad"));
        return;
      }
      setDraft({ ...draft, channels: [...draft.channels, { channelId: id, name: j.name, lang: newLang, enabled: true }] });
      setNewId("");
    } catch {
      toast.error(tr("admin_youtube_news_channel_bad"));
    } finally {
      setProbing(false);
    }
  };

  const refresh = async () => {
    const ok = await confirmAdminAction({
      level: adminActionLevel("runtimeSettingChange"),
      ko,
      title: tr("admin_youtube_news_refresh"),
      description: tr("admin_youtube_news_confirm_refresh"),
      confirmLabel: tr("admin_youtube_news_refresh"),
    });
    if (!ok.ok) return;
    setRefreshing(true);
    try {
      const res = await fetch(API, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "refresh" }),
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; items?: YoutubeNewsItems; error?: string };
      if (!res.ok || !j.ok) {
        toast.error(tr("admin_youtube_news_failed", { reason: j.error ?? `http_${res.status}` }));
        return;
      }
      if (j.items) setItems(j.items);
      toast.success(tr("admin_youtube_news_refreshed"));
    } catch {
      toast.error(tr("admin_youtube_news_failed", { reason: "network" }));
    } finally {
      setRefreshing(false);
    }
  };

  if (loading) return <AdminLoadingState ko={ko} />;
  if (loadError || !draft) return <AdminErrorState ko={ko} code={loadError ?? "load_failed"} onRetry={() => void load()} />;

  /** 「빼기」·「되돌리기」는 지금 저장된 설정에 바로 저장한다(편집 중 값이 있으면 함께 저장) */
  const toggleHidden = (videoId: string, hide: boolean) => {
    const hiddenVideoIds = hide ? [...draft.hiddenVideoIds.filter((v) => v !== videoId), videoId] : draft.hiddenVideoIds.filter((v) => v !== videoId);
    void put({ ...draft, hiddenVideoIds });
  };
  const run = items?.lastRun ?? null;
  const visible = (items?.items ?? []).filter((v) => !draft.hiddenVideoIds.includes(v.videoId));
  const hidden = (items?.items ?? []).filter((v) => draft.hiddenVideoIds.includes(v.videoId));

  return (
    <div className="space-y-4" data-admin-youtube-news>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <AdminPageHeader titleKey="admin_menu_community_youtube_news" description={tr("admin_youtube_news_desc")} />
        <div className="flex flex-wrap gap-2">
          <AdminActionButton variant="primary" disabled={!dirty || saving} onClick={() => void put(draft)}>
            {saving ? tr("admin_youtube_news_saving") : tr("admin_youtube_news_save")}
          </AdminActionButton>
          {dirty && saved ? (
            <AdminActionButton disabled={saving} onClick={() => setDraft(saved)}>
              {tr("admin_home_layout_revert")}
            </AdminActionButton>
          ) : null}
        </div>
      </div>

      <section className={`${BOX_CLS} space-y-4`}>
        <label className="inline-flex items-center gap-2 sam-text-body font-semibold">
          <input type="checkbox" checked={draft.enabled} onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })} data-admin-youtube-news-enabled />
          {tr("admin_youtube_news_enabled")}
        </label>
        <div className="flex flex-wrap gap-4">
          <label className="block">
            <span className="mb-1 block sam-text-helper text-sam-muted">{tr("admin_youtube_news_max_items")}</span>
            <select className={INPUT_CLS} value={draft.maxItems} onChange={(e) => setDraft({ ...draft, maxItems: Number(e.target.value) })}>
              {range(YOUTUBE_NEWS_MAX_ITEMS_MIN, YOUTUBE_NEWS_MAX_ITEMS_MAX).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block sam-text-helper text-sam-muted">{tr("admin_youtube_news_max_age")}</span>
            <select className={INPUT_CLS} value={draft.maxAgeDays} onChange={(e) => setDraft({ ...draft, maxAgeDays: Number(e.target.value) })}>
              {range(YOUTUBE_NEWS_MAX_AGE_MIN, YOUTUBE_NEWS_MAX_AGE_MAX).map((n) => (
                <option key={n} value={n}>
                  {tr("admin_youtube_news_days", { n })}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block sam-text-helper text-sam-muted">{tr("admin_youtube_news_topic")}</span>
            <input className={INPUT_CLS} value={draft.newsTopicSlug} maxLength={60} onChange={(e) => setDraft({ ...draft, newsTopicSlug: e.target.value.trim() })} />
          </label>
        </div>
      </section>

      <section className={BOX_CLS} data-admin-youtube-news-channels>
        <b className="sam-text-section-title">{tr("admin_youtube_news_channels")}</b>
        <div className="mt-2 divide-y divide-sam-border">
          {draft.channels.map((c) => (
            <div key={c.channelId} className="flex flex-wrap items-center gap-3 py-2">
              <label className="inline-flex items-center gap-1.5 sam-text-body">
                <input
                  type="checkbox"
                  checked={c.enabled}
                  onChange={(e) => setDraft({ ...draft, channels: draft.channels.map((x) => (x.channelId === c.channelId ? { ...x, enabled: e.target.checked } : x)) })}
                />
                {tr("admin_youtube_news_channel_on")}
              </label>
              <span className="min-w-0 flex-1">
                <span className="block truncate sam-text-body font-semibold">{c.name}</span>
                <span className="block truncate sam-text-helper text-sam-muted">
                  {c.channelId} · {c.lang.toUpperCase()}
                </span>
              </span>
              <AdminActionButton size="sm" onClick={() => setDraft({ ...draft, channels: draft.channels.filter((x) => x.channelId !== c.channelId) })}>
                {tr("admin_youtube_news_channel_remove")}
              </AdminActionButton>
            </div>
          ))}
        </div>
        {draft.channels.length < YOUTUBE_NEWS_CHANNELS_MAX ? (
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <label className="block">
              <span className="mb-1 block sam-text-helper text-sam-muted">{tr("admin_youtube_news_channel_id")}</span>
              <input className={`${INPUT_CLS} w-72`} value={newId} onChange={(e) => setNewId(e.target.value)} placeholder="UC…" />
            </label>
            <label className="block">
              <span className="mb-1 block sam-text-helper text-sam-muted">{tr("admin_youtube_news_channel_lang")}</span>
              <select className={INPUT_CLS} value={newLang} onChange={(e) => setNewLang(e.target.value as YoutubeNewsLang)}>
                {YOUTUBE_NEWS_LANGS.map((l) => (
                  <option key={l} value={l}>
                    {l.toUpperCase()}
                  </option>
                ))}
              </select>
            </label>
            <AdminActionButton disabled={probing || !newId.trim()} onClick={() => void addChannel()}>
              {probing ? tr("admin_youtube_news_channel_checking") : tr("admin_youtube_news_channel_add")}
            </AdminActionButton>
          </div>
        ) : null}
      </section>

      <section className={BOX_CLS} data-admin-youtube-news-items>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <b className="sam-text-section-title">{tr("admin_youtube_news_last_run")}</b>
            <p className="sam-text-body text-sam-muted" data-admin-youtube-news-last-run>
              {run
                ? tr("admin_youtube_news_last_run_line", {
                    time: phtTime(run.at),
                    ok: run.okChannels.length,
                    fail: run.failedChannels.length,
                    count: items?.items.length ?? 0,
                  })
                : tr("admin_youtube_news_last_run_none")}
            </p>
          </div>
          <AdminActionButton disabled={refreshing} onClick={() => void refresh()}>
            {refreshing ? tr("admin_youtube_news_refreshing") : tr("admin_youtube_news_refresh")}
          </AdminActionButton>
        </div>
        <div className="mt-3 sam-text-body font-semibold">{tr("admin_youtube_news_items")}</div>
        {visible.length === 0 ? <p className="sam-text-body text-sam-muted">{tr("admin_youtube_news_items_empty")}</p> : null}
        <div className="divide-y divide-sam-border">
          {visible.map((v) => (
            <div key={v.videoId} className="flex items-center gap-3 py-2" data-admin-youtube-news-item={v.videoId}>
              {/* eslint-disable-next-line @next/next/no-img-element -- 유튜브 미리보기 그림 */}
              <img src={youtubeThumbnailUrl(v.videoId)} alt="" width={96} height={54} className="shrink-0 rounded-ui-rect object-cover" style={{ width: 96, height: 54 }} />
              <span className="min-w-0 flex-1">
                <a href={youtubeWatchUrl(v.videoId)} target="_blank" rel="noreferrer" className="line-clamp-2 sam-text-body font-semibold text-sam-fg">
                  {v.title}
                </a>
                <span className="block sam-text-helper text-sam-muted">
                  {v.channelName} · {phtTime(v.publishedAt)}
                </span>
              </span>
              <AdminActionButton size="sm" disabled={saving} onClick={() => toggleHidden(v.videoId, true)}>
                {tr("admin_youtube_news_hide")}
              </AdminActionButton>
            </div>
          ))}
        </div>
        {hidden.length > 0 ? (
          <>
            <div className="mt-3 sam-text-body font-semibold">{tr("admin_youtube_news_hidden")}</div>
            <div className="divide-y divide-sam-border">
              {hidden.map((v) => (
                <div key={v.videoId} className="flex items-center gap-3 py-2 opacity-70">
                  <span className="min-w-0 flex-1 truncate sam-text-body">{v.title}</span>
                  <AdminActionButton size="sm" disabled={saving} onClick={() => toggleHidden(v.videoId, false)}>
                    {tr("admin_youtube_news_unhide")}
                  </AdminActionButton>
                </div>
              ))}
            </div>
          </>
        ) : null}
      </section>
    </div>
  );
}
