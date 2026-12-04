import { NextRequest } from "next/server";
import { revalidateTag } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireCommunityAdmin } from "@/lib/admin/community-admin/community-admin-guards";
import { appendCommunityAdminAudit } from "@/lib/admin/community-admin/community-admin-audit";
import { jsonError, jsonOk, parseJsonBody } from "@/lib/http/api-route";
import {
  isYoutubeChannelId,
  normalizeYoutubeNewsConfig,
  YOUTUBE_NEWS_CACHE_TAG,
  YOUTUBE_NEWS_CHANNELS_MAX,
  YOUTUBE_NEWS_CONFIG_KEY,
} from "@/lib/news/youtube-news-contract";
import {
  loadYoutubeNewsConfigFromStore,
  loadYoutubeNewsItemsFromStore,
  probeYoutubeChannel,
  refreshYoutubeNews,
} from "@/lib/news/youtube-news.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** 어드민 「유튜브 뉴스」 — 설정·지금 목록·마지막 실행 */
export async function GET() {
  const auth = await requireCommunityAdmin("content");
  if (!auth.ok) return auth.response;
  const sb = auth.sb as SupabaseClient;
  try {
    const [cfg, items] = await Promise.all([loadYoutubeNewsConfigFromStore(sb), loadYoutubeNewsItemsFromStore(sb)]);
    return jsonOk({ ...cfg, items });
  } catch (e) {
    console.error("[GET admin youtube-news]", e);
    return jsonError("read_failed", 503);
  }
}

/**
 * 설정 저장 — 본문 `{ config, expectedRevision }`. 읽은 판과 지금 판이 다르면 409 로 멈춘다(다시 덮어쓰지 않음).
 * 결과 목록(`youtube_news_items`)은 건드리지 않는다 — 예약 작업만 쓴다.
 */
export async function PUT(req: NextRequest) {
  const auth = await requireCommunityAdmin("content");
  if (!auth.ok) return auth.response;
  const parsed = await parseJsonBody<{ config?: unknown; expectedRevision?: unknown }>(req);
  if (!parsed.ok) return parsed.response;
  const expected = parsed.value.expectedRevision ?? null;
  if (expected !== null && typeof expected !== "string") return jsonError("invalid_expected_revision", 400);
  const raw = parsed.value.config;
  if (!raw || typeof raw !== "object") return jsonError("invalid_body", 400);
  const rawChannels = (raw as { channels?: unknown }).channels;
  if (!Array.isArray(rawChannels) || rawChannels.length > YOUTUBE_NEWS_CHANNELS_MAX) return jsonError("invalid_channels", 400);
  for (const c of rawChannels) {
    const id = c && typeof c === "object" ? String((c as { channelId?: unknown }).channelId ?? "") : "";
    if (!isYoutubeChannelId(id)) return jsonError("invalid_channel_id", 400);
  }
  const config = normalizeYoutubeNewsConfig(raw);

  const sb = auth.sb as SupabaseClient;
  let current: Awaited<ReturnType<typeof loadYoutubeNewsConfigFromStore>>;
  try {
    current = await loadYoutubeNewsConfigFromStore(sb);
  } catch {
    return jsonError("read_failed", 503);
  }
  if ((current.revision ?? null) !== expected) return jsonError("stale_revision", 409, { revision: current.revision });

  const nextUpdatedAt = new Date().toISOString();
  const value = config as unknown as Record<string, unknown>;
  if (expected === null) {
    const { error } = await sb.from("admin_settings").insert({ key: YOUTUBE_NEWS_CONFIG_KEY, value_json: value, updated_at: nextUpdatedAt });
    if (error) return error.code === "23505" ? jsonError("stale_revision", 409) : jsonError("save_failed", 500);
  } else {
    const { data, error } = await sb
      .from("admin_settings")
      .update({ value_json: value, updated_at: nextUpdatedAt })
      .eq("key", YOUTUBE_NEWS_CONFIG_KEY)
      .eq("updated_at", expected)
      .select("key");
    if (error) return jsonError("save_failed", 500);
    if (!data || data.length === 0) return jsonError("stale_revision", 409);
  }
  await appendCommunityAdminAudit(sb, req, {
    actorId: auth.userId,
    targetType: "youtube_news_config",
    targetId: "global",
    action: "youtube_news.config_update",
    before: current.source === "db" ? { value_json: current.config } : null,
    after: { value_json: config },
  });
  revalidateTag(YOUTUBE_NEWS_CACHE_TAG, { expire: 0 });
  return jsonOk({ source: "db", config, revision: nextUpdatedAt });
}

/**
 * 한 번 실행 — `{ action: "refresh" }` = 예약 작업과 같은 받기 1번,
 * `{ action: "probe", channelId }` = 채널 RSS 를 1번 받아 이름 확인(저장 안 함).
 */
export async function POST(req: NextRequest) {
  const auth = await requireCommunityAdmin("content");
  if (!auth.ok) return auth.response;
  const parsed = await parseJsonBody<{ action?: unknown; channelId?: unknown }>(req);
  if (!parsed.ok) return parsed.response;
  const sb = auth.sb as SupabaseClient;
  const action = parsed.value.action;
  if (action === "probe") {
    const channelId = String(parsed.value.channelId ?? "").trim();
    if (!isYoutubeChannelId(channelId)) return jsonError("invalid_channel_id", 400);
    const probe = await probeYoutubeChannel(channelId);
    if (!probe) return jsonError("channel_not_found", 404);
    return jsonOk({ channelId, name: probe.name, latest: probe.latest });
  }
  if (action === "refresh") {
    try {
      const r = await refreshYoutubeNews(sb);
      revalidateTag(YOUTUBE_NEWS_CACHE_TAG, { expire: 0 });
      await appendCommunityAdminAudit(sb, req, {
        actorId: auth.userId,
        targetType: "youtube_news_items",
        targetId: "global",
        action: "youtube_news.refresh",
        after: { wrote: r.wrote, items: r.items.length, failedChannels: r.failedChannels, error: r.error },
      });
      const items = await loadYoutubeNewsItemsFromStore(sb);
      return jsonOk({ result: { wrote: r.wrote, error: r.error, checked: r.checked, excluded: r.excluded }, items });
    } catch (e) {
      console.error("[POST admin youtube-news refresh]", e);
      return jsonError("refresh_failed", 500);
    }
  }
  return jsonError("invalid_action", 400);
}
