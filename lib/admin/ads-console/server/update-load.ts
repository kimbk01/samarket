/**
 * 수정·복사할 광고 읽기 (설계 plan-v4 §5-1 · §6-3) — 종류마다 **기존** 어드민 읽기 API 처리 함수를 같은 요청으로 부르고,
 * 응답을 폼 값으로 옮긴다(`update-source-map.ts`). 판 번호 = 기존 판(updated_at·홈 구성 revision) + 값 지문.
 */
import "server-only";
import { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { GET as feedAdGet } from "@/app/api/admin/feed-ads/[campaignId]/route";
import { GET as feedAdRequestGet } from "@/app/api/admin/feed-ad-requests/[id]/route";
import { GET as deliveryAdGet } from "@/app/api/admin/delivery-ads/[campaignId]/route";
import { GET as popupGet } from "@/app/api/admin/platform-popup-campaigns/[campaignId]/route";
import { GET as introPoolGet } from "@/app/api/admin/launch-intro/pool/route";
import { GET as myBannerGet } from "@/app/api/admin/banners/[id]/route";
import { loadHomeLayoutFromStore } from "@/lib/home/load-home-layout-server";
import { loadAdsConsoleRow } from "@/lib/admin/ads-console/server/load-ads-console";
import type { AdsConsoleKind } from "@/lib/admin/ads-console/types";
import type { AdsFormSpotPreset } from "@/lib/admin/ads-console/new-kinds";
import { adsFormFingerprint, type AdsFormSource } from "@/lib/admin/ads-console/server/update-dispatch";
import {
  deliveryValuesOf,
  eventHeroValuesOf,
  feedMemberValuesOf,
  feedPresetOf,
  feedValuesOf,
  homeBannerValuesOf,
  introValuesOf,
  myBannerValuesOf,
  periodOnlyValuesOf,
  popupValuesOf,
} from "@/lib/admin/ads-console/server/update-source-map";

/** 기존 route 처리 함수 — 주소 값(params) 모양은 route 마다 다르다 (Next 16: `{ params: Promise<P> }`) */
type RouteHandler<P> = (req: NextRequest, ctx: { params: Promise<P> }) => Promise<Response>;

function sub(req: NextRequest, path: string): NextRequest {
  const headers = new Headers(req.headers);
  headers.delete("content-length");
  return new NextRequest(new URL(path, req.url), { method: "GET", headers });
}

async function get<P extends Record<string, string>>(h: RouteHandler<P>, req: NextRequest, path: string, params: P) {
  const res = await h(sub(req, path), { params: Promise.resolve(params) });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: res.ok && body.ok !== false, status: res.status, body };
}

export type AdsFormLoadResult = { ok: true; source: AdsFormSource } | { ok: false; error: string; status: number };

const enc = encodeURIComponent;

export async function loadAdsFormSource(
  ctx: { req: NextRequest; sb: SupabaseClient },
  consoleKind: AdsConsoleKind,
  id: string,
  lang: "ko" | "en"
): Promise<AdsFormLoadResult> {
  const done = (
    formKind: AdsFormSource["formKind"],
    values: AdsFormSource["values"],
    opts: { preset?: AdsFormSpotPreset | null; native?: Record<string, unknown>; advertiserClass?: AdsFormSource["advertiserClass"]; nativeRevision?: string | null }
  ): AdsFormLoadResult => ({
    ok: true,
    source: {
      consoleKind,
      id,
      formKind,
      values,
      preset: opts.preset ?? null,
      native: opts.native ?? {},
      advertiserClass: opts.advertiserClass ?? "operator",
      revision: adsFormFingerprint(opts.nativeRevision ?? null, values),
    },
  });
  const notFound = (status = 404): AdsFormLoadResult => ({ ok: false, error: status === 404 ? "not_found" : "load_failed", status });

  switch (consoleKind) {
    case "feed_admin": {
      const r = await get(feedAdGet, ctx.req, `/api/admin/feed-ads/${enc(id)}`, { campaignId: id });
      if (!r.ok) return notFound(r.status);
      const c = r.body.campaign as Parameters<typeof feedValuesOf>[0] & { domain?: unknown };
      const m = feedValuesOf(c);
      return done(m.formKind, m.values, { preset: m.preset, native: { domain: c.domain } });
    }
    case "feed_member": {
      const r = await get(feedAdRequestGet, ctx.req, `/api/admin/feed-ad-requests/${enc(id)}`, { id });
      if (r.ok) {
        const values = feedMemberValuesOf(r.body as Parameters<typeof feedMemberValuesOf>[0]);
        const req = (r.body.request ?? {}) as { domain?: unknown; placement?: unknown };
        return done("feed_member", values, {
          preset: feedPresetOf(req.placement),
          native: { requestId: id, domain: req.domain },
          advertiserClass: "member",
        });
      }
      if (r.status !== 404) return notFound(r.status);
      // 신청 기록 없는 회원 캠페인 (원장 id = 캠페인 id)
      const c = await get(feedAdGet, ctx.req, `/api/admin/feed-ads/${enc(id)}`, { campaignId: id });
      if (!c.ok) return notFound(c.status);
      const camp = c.body.campaign as Parameters<typeof feedValuesOf>[0] & { domain?: unknown };
      const m = feedValuesOf(camp);
      return done("feed_member", m.values, { preset: m.preset, native: { requestId: null, domain: camp.domain }, advertiserClass: "member" });
    }
    case "trade_promotion":
    case "community_promotion": {
      const row = await loadAdsConsoleRow(ctx.sb, consoleKind, id, lang);
      if (!row) return notFound();
      return done("promotion", periodOnlyValuesOf("promotion", row), { advertiserClass: "member" });
    }
    case "delivery_banner":
    case "delivery_sponsored": {
      const product = consoleKind === "delivery_banner" ? "banner" : "store_sponsored";
      const r = await get(deliveryAdGet, ctx.req, `/api/admin/delivery-ads/${enc(id)}?product=${product}`, { campaignId: id });
      if (!r.ok) return notFound(r.status);
      const item = (r.body.campaign ?? {}) as Parameters<typeof deliveryValuesOf>[0] & { updatedAt?: unknown; campaignSource?: unknown };
      const m = deliveryValuesOf(item, (r.body.creative ?? null) as Parameters<typeof deliveryValuesOf>[1]);
      const updatedAt = String(item.updatedAt ?? "");
      return done(m.formKind, m.values, {
        preset: m.preset,
        native: { updatedAt },
        nativeRevision: updatedAt,
        advertiserClass: String(item.campaignSource ?? "") === "DIBAY_FIRST_PARTY" ? "operator" : "store",
      });
    }
    case "popup_admin":
    case "ptr": {
      const r = await get(popupGet, ctx.req, `/api/admin/platform-popup-campaigns/${enc(id)}`, { campaignId: id });
      if (!r.ok) return notFound(r.status);
      const c = (r.body.campaign ?? {}) as Parameters<typeof popupValuesOf>[0] & { updatedAt?: unknown };
      const m = popupValuesOf(c);
      return done(m.formKind, m.values, { nativeRevision: String(c.updatedAt ?? "") });
    }
    case "intro": {
      const r = await get(introPoolGet, ctx.req, "/api/admin/launch-intro/pool", {});
      if (!r.ok) return notFound(r.status);
      const items = Array.isArray(r.body.items) ? (r.body.items as Array<Record<string, unknown>>) : [];
      const it = items.find((x) => String(x.id ?? "") === id);
      if (!it) return notFound();
      const updatedAt = String(it.updated_at ?? "");
      return done("intro", introValuesOf(it), { native: { updatedAt }, nativeRevision: updatedAt });
    }
    case "home_banner": {
      let layout: Awaited<ReturnType<typeof loadHomeLayoutFromStore>>;
      try {
        layout = await loadHomeLayoutFromStore();
      } catch {
        return notFound(503);
      }
      const b = layout.config.banners.find((x) => x.id === id);
      if (!b) return notFound();
      const revision = layout.revision ?? null;
      return done("home_banner", homeBannerValuesOf(b, lang), { native: { revision }, nativeRevision: revision });
    }
    case "my_banner": {
      const r = await get(myBannerGet, ctx.req, `/api/admin/banners/${enc(id)}`, { id });
      if (!r.ok) return notFound(r.status);
      const b = (r.body.banner ?? {}) as Parameters<typeof myBannerValuesOf>[0] & { updatedAt?: unknown };
      return done("my_banner", myBannerValuesOf(b), { nativeRevision: String(b.updatedAt ?? "") });
    }
    case "event_hero": {
      // 읽기만 (쓰기는 기존 이벤트 배포 저장 경로)
      const { data, error } = await ctx.sb
        .from("platform_promotion_distributions")
        .select("id, content_id, content_type, channel, enabled, config, updated_at")
        .eq("id", id)
        .maybeSingle();
      if (error) return notFound(500);
      const row = (data ?? null) as {
        content_id?: string;
        enabled?: boolean | null;
        config?: Record<string, unknown> | null;
        updated_at?: string;
      } | null;
      if (!row) return notFound();
      return done("event_hero", eventHeroValuesOf(row), {
        // 수정은 원래 저장값 위에 바뀐 칸만 덮고 켜짐/꺼짐은 그대로 둔다 (`eventHeroBody`)
        native: {
          eventId: row.content_id ?? "",
          enabled: row.enabled === true,
          config: row.config && typeof row.config === "object" ? row.config : {},
        },
        nativeRevision: String(row.updated_at ?? ""),
      });
    }
    default:
      return { ok: false, error: "kind_not_editable", status: 400 };
  }
}
