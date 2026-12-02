/**
 * 광고 폼 쓰기 함수 (설계 plan-v4 §6-3 · §6-5) — 종류마다 **기존** 만들기·수정 API 처리 함수를 같은 요청(같은 로그인·권한)으로 부른다.
 * 업무 규칙(기간·연결·자리 수·규격·권한·감사 기록)은 그 처리 함수가 그대로 한다. 여기서는 순서만 잇는다.
 * (같은 방식: `dispatch-ads-console-action.ts` · `operator-banner-actions.ts` 의 subRequest)
 */
import "server-only";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { POST as feedAdsPost } from "@/app/api/admin/feed-ads/route";
import { PATCH as feedAdPatch } from "@/app/api/admin/feed-ads/[campaignId]/route";
import { PATCH as feedAdRequestPatch } from "@/app/api/admin/feed-ad-requests/[id]/route";
import { POST as adsConsoleActionPost } from "@/app/api/admin/ads-console/action/route";
import { POST as deliveryFirstPartyPost } from "@/app/api/admin/delivery-ads/first-party/route";
import { PATCH as deliveryAdPatch } from "@/app/api/admin/delivery-ads/[campaignId]/route";
import { GET as popupListGet, POST as popupCreatePost } from "@/app/api/admin/platform-popup-campaigns/route";
import { PATCH as popupPatch } from "@/app/api/admin/platform-popup-campaigns/[campaignId]/route";
import {
  DELETE as popupCreativeDelete,
  POST as popupCreativePost,
} from "@/app/api/admin/platform-popup-campaigns/[campaignId]/creative/route";
import { POST as popupTransitionPost } from "@/app/api/admin/platform-popup-campaigns/[campaignId]/transition/route";
import { GET as introPoolGet, POST as introPoolPost } from "@/app/api/admin/launch-intro/pool/route";
import { PATCH as introPoolPatch } from "@/app/api/admin/launch-intro/pool/[creativeId]/route";
import { PUT as homeLayoutPut } from "@/app/api/admin/home-layout/route";
import { GET as myBannersGet, POST as myBannerPost } from "@/app/api/admin/banners/route";
import { PATCH as myBannerPatch } from "@/app/api/admin/banners/[id]/route";
import { PUT as eventDistributionPut } from "@/app/api/admin/platform-events/[eventId]/distribution/route";
import { loadHomeLayoutFromStore } from "@/lib/home/load-home-layout-server";
import { emptyHomeText } from "@/lib/home/home-layout-contract";
import { LAUNCH_INTRO_DRAFT_BUCKET } from "@/lib/launch-intro/document";
import { STORE_BANNER_AD_CAMPAIGN_TABLE } from "@/lib/stores/store-banner-ad-campaign-authority";
import { STORE_PAID_AD_CAMPAIGN_TABLE } from "@/lib/stores/store-paid-ad-campaign-authority";
import { adsFormOrderNumber, type AdsFormValues } from "@/lib/admin/ads-console/new-kinds";
import type {
  AdsFormCreateInput,
  AdsFormEditInput,
  AdsFormSaveResult,
  AdsFormWriters,
} from "@/lib/admin/ads-console/server/update-dispatch";
import {
  applyHomeBannerValues,
  deliveryCreateBody,
  deliveryPatchOps,
  eventHeroBody,
  feedCreateBody,
  feedMemberPatchBodies,
  feedPatchBody,
  insertHomeBanner,
  introBody,
  myBannerBody,
  phtLocalToIso,
  popupPatchBody,
  popupTransitionBody,
  type HomeBannerLike,
} from "@/lib/admin/ads-console/server/update-payloads";
import { fetchOwnStorageImage, imageFile } from "@/lib/admin/ads-console/server/update-image";

/** 기존 route 처리 함수 — 주소 값(params) 모양은 route 마다 다르다 (Next 16: `{ params: Promise<P> }`) */
type RouteHandler<P> = (req: NextRequest, ctx: { params: Promise<P> }) => Promise<Response>;
type NoCtxHandler = (req: NextRequest) => Promise<Response>;
type Called = { ok: boolean; status: number; body: Record<string, unknown> };

export type AdsFormWriterContext = { req: NextRequest; sb: SupabaseClient };

function sub(req: NextRequest, path: string, method: string, body?: unknown): NextRequest {
  const headers = new Headers(req.headers);
  headers.delete("content-length");
  headers.set("content-type", "application/json");
  return new NextRequest(new URL(path, req.url), {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

function subForm(req: NextRequest, path: string, form: FormData): NextRequest {
  const headers = new Headers(req.headers);
  headers.delete("content-length");
  headers.delete("content-type");
  return new NextRequest(new URL(path, req.url), { method: "POST", headers, body: form });
}

async function read(res: Response): Promise<Called> {
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: res.ok && body.ok !== false, status: res.status, body };
}

/** 주소 값이 없는 route (`POST /api/admin/feed-ads` 등) */
function call(h: NoCtxHandler, r: NextRequest): Promise<Called>;
/** 주소 값이 있는 route — 그 route 의 params 모양 그대로 */
function call<P extends Record<string, string>>(h: RouteHandler<P>, r: NextRequest, params: P): Promise<Called>;
async function call<P extends Record<string, string>>(
  h: NoCtxHandler | RouteHandler<P>,
  r: NextRequest,
  params?: P
): Promise<Called> {
  if (params === undefined) return read(await (h as NoCtxHandler)(r));
  return read(await (h as RouteHandler<P>)(r, { params: Promise.resolve(params) }));
}

const failOf = (c: Called, partialId?: string): AdsFormSaveResult => ({
  ok: false,
  error: typeof c.body.error === "string" ? c.body.error : "save_failed",
  status: c.status >= 400 ? c.status : 500,
  ...(partialId ? { partialId } : {}),
});

const fail = (error: string, status: number, partialId?: string): AdsFormSaveResult => ({
  ok: false,
  error,
  status,
  ...(partialId ? { partialId } : {}),
});

/* ───────── 피드 배너 ───────── */

function feedWriter(ctx: AdsFormWriterContext, domain: "community" | "trade") {
  return {
    async create(input: AdsFormCreateInput): Promise<AdsFormSaveResult> {
      const r = await call(feedAdsPost, sub(ctx.req, "/api/admin/feed-ads", "POST", feedCreateBody(domain, input.preset, input.values, input.intent, input.nowIso)));
      const id = String(r.body.campaignId ?? "");
      if (!r.ok || !id) return failOf(r, id || undefined);
      return { ok: true, kind: "feed_admin", id };
    },
    async edit(input: AdsFormEditInput): Promise<AdsFormSaveResult> {
      const id = input.source.id;
      const r = await call(
        feedAdPatch,
        sub(ctx.req, `/api/admin/feed-ads/${encodeURIComponent(id)}`, "PATCH", feedPatchBody(domain, input.values, input.changed)),
        { campaignId: id }
      );
      return r.ok ? { ok: true, kind: "feed_admin", id } : failOf(r);
    },
  };
}

function feedMemberWriter(ctx: AdsFormWriterContext) {
  return {
    async edit(input: AdsFormEditInput): Promise<AdsFormSaveResult> {
      const src = input.source;
      const requestId = typeof src.native.requestId === "string" ? src.native.requestId : null;
      if (!requestId) {
        // 신청 기록 없는 회원 캠페인 = 그림만 (`planFeedAdCampaignPatch` MEMBER_REQUESTED 규칙)
        if (input.changed.some((f) => f !== "image")) return fail("member_requested_creative_only", 400);
        const domain = src.native.domain === "trade" ? "trade" : "community";
        const r = await call(
          feedAdPatch,
          sub(ctx.req, `/api/admin/feed-ads/${encodeURIComponent(src.id)}`, "PATCH", feedPatchBody(domain, input.values, ["image"])),
          { campaignId: src.id }
        );
        return r.ok ? { ok: true, kind: src.consoleKind, id: src.id } : failOf(r);
      }
      const plan = feedMemberPatchBodies(src.values, input.values, input.changed, input.reason);
      if (!plan.ok) return fail(plan.error, 400);
      for (const body of plan.bodies) {
        const r = await call(
          feedAdRequestPatch,
          sub(ctx.req, `/api/admin/feed-ad-requests/${encodeURIComponent(requestId)}`, "PATCH", body),
          { id: requestId }
        );
        if (!r.ok) return failOf(r);
      }
      return { ok: true, kind: src.consoleKind, id: src.id };
    },
  };
}

/* ───────── 상위노출 (기간만 — 광고 콘솔 조치 「기간 수정」) ───────── */

function promotionWriter(ctx: AdsFormWriterContext) {
  return {
    async edit(input: AdsFormEditInput): Promise<AdsFormSaveResult> {
      const src = input.source;
      if (input.values.startAt !== src.values.startAt) return fail("promotion_start_locked", 400);
      const r = await call(
        adsConsoleActionPost,
        sub(ctx.req, "/api/admin/ads-console/action", "POST", {
          kind: src.consoleKind,
          id: src.id,
          action: "edit_period",
          payload: { endAt: phtLocalToIso(input.values.endAt), reason: input.reason, lang: input.lang },
        })
      );
      return r.ok ? { ok: true, kind: src.consoleKind, id: src.id } : failOf(r);
    },
  };
}

/* ───────── DIPICK ───────── */

async function deliveryUpdatedAt(sb: SupabaseClient, table: string, id: string): Promise<string | null> {
  const { data } = await sb.from(table).select("updated_at").eq("id", id).maybeSingle();
  const v = (data ?? null) as { updated_at?: string } | null;
  return v?.updated_at ?? null;
}

function deliveryWriter(ctx: AdsFormWriterContext, productKind: "banner" | "store_sponsored") {
  const table = productKind === "banner" ? STORE_BANNER_AD_CAMPAIGN_TABLE : STORE_PAID_AD_CAMPAIGN_TABLE;
  return {
    async create(input: AdsFormCreateInput): Promise<AdsFormSaveResult> {
      const r = await call(
        deliveryFirstPartyPost,
        sub(ctx.req, "/api/admin/delivery-ads/first-party", "POST", deliveryCreateBody(input.preset, input.values, input.intent, input.nowIso, input.reason || null))
      );
      const id = String(r.body.campaignId ?? "");
      if (!r.ok || !id) return failOf(r);
      return { ok: true, kind: "delivery_banner", id };
    },
    async edit(input: AdsFormEditInput): Promise<AdsFormSaveResult> {
      const src = input.source;
      // 첫 호출 = 화면이 읽은 판(updated_at) — 그 사이 다른 저장이 있으면 기존 writer 가 409(stale_updated_at)
      let expectedUpdatedAt = typeof src.native.updatedAt === "string" ? src.native.updatedAt : "";
      for (const op of deliveryPatchOps(productKind, input.values, input.changed, input.reason)) {
        const r = await call(
          deliveryAdPatch,
          sub(ctx.req, `/api/admin/delivery-ads/${encodeURIComponent(src.id)}`, "PATCH", { ...op, expectedUpdatedAt }),
          { campaignId: src.id }
        );
        if (!r.ok) return failOf(r);
        // 다음 op 는 방금 내가 저장한 판으로
        expectedUpdatedAt = (await deliveryUpdatedAt(ctx.sb, table, src.id)) ?? "";
      }
      return { ok: true, kind: src.consoleKind, id: src.id };
    },
  };
}

/* ───────── 팝업 · 당겨서 새로고침 ───────── */

async function popupPriorities(ctx: AdsFormWriterContext, ptr: boolean): Promise<number[]> {
  const r = await call(popupListGet, sub(ctx.req, "/api/admin/platform-popup-campaigns", "GET"));
  const items = Array.isArray(r.body.items) ? (r.body.items as Array<{ priority?: unknown; presentationType?: unknown; status?: unknown }>) : [];
  return items
    .filter((i) => (String(i.presentationType ?? "") === "ptr_reveal") === ptr)
    .filter((i) => !["ended", "rejected", "archived"].includes(String(i.status ?? "")))
    .map((i) => Number(i.priority ?? 0));
}

async function uploadPopupCreative(
  ctx: AdsFormWriterContext,
  campaignId: string,
  url: string,
  mode: { creativeMode: "card" | "ptr_band"; variant?: "tablet" | "default" | "logo" },
  altText: string
): Promise<Called | { ok: false; status: number; body: { error: string } }> {
  const img = await fetchOwnStorageImage(url);
  if (!img.ok) return { ok: false, status: 400, body: { error: img.error } };
  const form = new FormData();
  form.set("file", imageFile(img, mode.variant ?? "creative"));
  form.set("creativeMode", mode.creativeMode);
  if (mode.variant) form.set("variant", mode.variant);
  if (mode.creativeMode === "card") form.set("applyCrop", "center");
  if (altText) form.set("altText", altText);
  return call(
    popupCreativePost,
    subForm(ctx.req, `/api/admin/platform-popup-campaigns/${encodeURIComponent(campaignId)}/creative`, form),
    { campaignId }
  );
}

async function popupCreatives(
  ctx: AdsFormWriterContext,
  kind: "popup" | "ptr",
  id: string,
  v: AdsFormValues,
  before: AdsFormValues | null,
  reason = ""
) {
  if (kind === "popup") {
    if (v.image.mainUrl && v.image.mainUrl !== before?.image.mainUrl) {
      const r = await uploadPopupCreative(ctx, id, v.image.mainUrl, { creativeMode: "card" }, v.name.trim());
      if (!r.ok) return r;
    }
    return null;
  }
  // 당겨서 새로고침 = 띠 1장(8:1 태블릿 띠) + 로고 (설계 §4 · 휴대폰 띠 자동 자르기는 D 의 고객 화면)
  if (v.image.mainUrl && v.image.mainUrl !== before?.image.mainUrl) {
    const r = await uploadPopupCreative(ctx, id, v.image.mainUrl, { creativeMode: "ptr_band", variant: "tablet" }, v.name.trim());
    if (!r.ok) return r;
  }
  // 휴대폰 띠(4:1)는 선택 — 따로 올렸을 때만 (없으면 고객 화면이 태블릿 띠 가운데를 잘라 쓴다)
  if (v.image.wideUrl && v.image.wideUrl !== before?.image.wideUrl) {
    const r = await uploadPopupCreative(ctx, id, v.image.wideUrl, { creativeMode: "ptr_band", variant: "default" }, v.name.trim());
    if (!r.ok) return r;
  }
  // 광고 감사 2026-12-01: 휴대폰 띠를 「삭제」하고 저장하면 서버에서도 지운다 — 예전에는 화면 값만 비워 휴대폰(고객 대부분)에
  // 지운 그림이 계속 나왔다. 서버 삭제 경로(재검토 규칙·감사 기록 포함)를 그대로 쓴다.
  if (!v.image.wideUrl && before?.image.wideUrl) {
    const r = await call(
      popupCreativeDelete,
      sub(ctx.req, `/api/admin/platform-popup-campaigns/${encodeURIComponent(id)}/creative?variant=default`, "DELETE", {
        reason: reason.trim() || v.name.trim(),
      }),
      { campaignId: id }
    );
    if (!r.ok) return r;
  }
  if (v.logo.mainUrl && v.logo.mainUrl !== before?.logo.mainUrl) {
    const r = await uploadPopupCreative(ctx, id, v.logo.mainUrl, { creativeMode: "ptr_band", variant: "logo" }, v.name.trim());
    if (!r.ok) return r;
  }
  return null;
}

function popupWriter(ctx: AdsFormWriterContext, kind: "popup" | "ptr") {
  const consoleKind = kind === "ptr" ? "ptr" : "popup_admin";
  return {
    async create(input: AdsFormCreateInput): Promise<AdsFormSaveResult> {
      const v = input.values;
      // 「위가 먼저」 → 팝업·당김 priority 는 큰 숫자 먼저
      const priority = adsFormOrderNumber("desc", await popupPriorities(ctx, kind === "ptr"), v.order);
      const made = await call(
        popupCreatePost,
        sub(ctx.req, "/api/admin/platform-popup-campaigns", "POST", {
          name: v.name.trim(),
          surfaces: v.surfaces.length ? v.surfaces : ["GLOBAL"],
          priority,
          ...(kind === "ptr" ? { presentationType: "ptr_reveal" } : {}),
        })
      );
      const id = String(made.body.id ?? "");
      if (!made.ok || !id) return failOf(made);
      // 이 뒤 실패 = 초안은 남는다(partialId) — 화면은 그 광고 상세로 보내 이어서 고치게 한다
      const patched = await call(
        popupPatch,
        sub(ctx.req, `/api/admin/platform-popup-campaigns/${encodeURIComponent(id)}`, "PATCH", popupPatchBody(kind, v, "all", priority)),
        { campaignId: id }
      );
      if (!patched.ok) return failOf(patched, id);
      const cr = await popupCreatives(ctx, kind, id, v, null);
      if (cr) return failOf(cr as Called, id);
      const tr = popupTransitionBody(input.intent, input.reason);
      if (tr) {
        const t = await call(
          popupTransitionPost,
          sub(ctx.req, `/api/admin/platform-popup-campaigns/${encodeURIComponent(id)}/transition`, "POST", tr),
          { campaignId: id }
        );
        if (!t.ok) return failOf(t, id);
      }
      return { ok: true, kind: consoleKind, id };
    },
    async edit(input: AdsFormEditInput): Promise<AdsFormSaveResult> {
      const id = input.source.id;
      const fieldsOnly = input.changed.filter((f) => f !== "image" && f !== "logo");
      if (fieldsOnly.length) {
        const r = await call(
          popupPatch,
          sub(ctx.req, `/api/admin/platform-popup-campaigns/${encodeURIComponent(id)}`, "PATCH", popupPatchBody(kind, input.values, fieldsOnly, null)),
          { campaignId: id }
        );
        if (!r.ok) return failOf(r);
      }
      const cr = await popupCreatives(ctx, kind, id, input.values, input.source.values, input.reason);
      if (cr) return failOf(cr as Called);
      return { ok: true, kind: input.source.consoleKind, id };
    },
  };
}

/* ───────── 인트로 ───────── */

function introWriter(ctx: AdsFormWriterContext) {
  return {
    async create(input: AdsFormCreateInput): Promise<AdsFormSaveResult> {
      const v = input.values;
      const img = await fetchOwnStorageImage(v.image.mainUrl ?? "");
      if (!img.ok) return fail(img.error, 400);
      if (!["png", "jpg", "webp"].includes(img.ext)) return fail("image_type_invalid", 400);
      // 기존 인트로 업로드와 같은 초안 칸(draft/<uuid>.<ext>)에 둔 뒤 기존 만들기가 검사·복사한다
      const draftPath = `draft/${randomUUID()}.${img.ext}`;
      const up = await ctx.sb.storage.from(LAUNCH_INTRO_DRAFT_BUCKET).upload(draftPath, img.bytes, { contentType: img.mime, upsert: false });
      if (up.error) return fail("draft_upload_failed", 500);
      const pool = await call(introPoolGet, sub(ctx.req, "/api/admin/launch-intro/pool", "GET"));
      const orders = Array.isArray(pool.body.items)
        ? (pool.body.items as Array<{ sort_order?: unknown; status?: unknown }>)
            .filter((i) => String(i.status ?? "") !== "ended")
            .map((i) => Number(i.sort_order ?? 0))
        : [];
      // 인트로 sort_order = 작은 숫자 먼저
      const sortOrder = adsFormOrderNumber("asc", orders, v.order);
      const r = await call(
        introPoolPost,
        sub(ctx.req, "/api/admin/launch-intro/pool", "POST", { ...introBody(v, input.intent, "all", input.nowIso, sortOrder), draftPath })
      );
      const id = String((r.body.item as { id?: unknown } | undefined)?.id ?? "");
      if (!r.ok || !id) return failOf(r);
      return { ok: true, kind: "intro", id };
    },
    async edit(input: AdsFormEditInput): Promise<AdsFormSaveResult> {
      const id = input.source.id;
      const r = await call(
        introPoolPatch,
        sub(ctx.req, `/api/admin/launch-intro/pool/${encodeURIComponent(id)}`, "PATCH", {
          ...introBody(input.values, null, input.changed, input.nowIso, null),
          expectedUpdatedAt: input.source.native.updatedAt,
        }),
        { creativeId: id }
      );
      return r.ok ? { ok: true, kind: "intro", id } : failOf(r);
    },
  };
}

/* ───────── 홈 배너 (홈 구성 · 읽은 판 번호로만 저장) ───────── */

function homeBannerWriter(ctx: AdsFormWriterContext) {
  return {
    async create(input: AdsFormCreateInput): Promise<AdsFormSaveResult> {
      let layout: Awaited<ReturnType<typeof loadHomeLayoutFromStore>>;
      try {
        layout = await loadHomeLayoutFromStore();
      } catch {
        return fail("read_failed", 503);
      }
      const id = `banner-${randomUUID().slice(0, 8)}`;
      const blank = {
        id,
        imageUrl: "",
        ratio: "16:9",
        size: "m",
        side: "right",
        titleSize: "m",
        title: emptyHomeText(),
        titleMarked: emptyHomeText(),
        body: emptyHomeText(),
        href: "",
        audience: "all",
        visible: false,
        adLabel: false,
        chip: emptyHomeText(),
        ctaLabel: emptyHomeText(),
        startsAt: "",
        endsAt: "",
      } as HomeBannerLike;
      const banner = applyHomeBannerValues(blank, input.values, "all", input.lang, input.intent, input.nowIso);
      const banners = insertHomeBanner(layout.config.banners as unknown as HomeBannerLike[], banner, input.values.order);
      const r = await call(
        homeLayoutPut,
        sub(ctx.req, "/api/admin/home-layout", "PUT", {
          config: { ...layout.config, banners },
          expectedRevision: layout.revision ?? null,
        })
      );
      return r.ok ? { ok: true, kind: "home_banner", id } : failOf(r);
    },
    async edit(input: AdsFormEditInput): Promise<AdsFormSaveResult> {
      let layout: Awaited<ReturnType<typeof loadHomeLayoutFromStore>>;
      try {
        layout = await loadHomeLayoutFromStore();
      } catch {
        return fail("read_failed", 503);
      }
      const list = layout.config.banners as unknown as HomeBannerLike[];
      const idx = list.findIndex((b) => b.id === input.source.id);
      if (idx < 0) return fail("not_found", 404);
      const next = [...list];
      next[idx] = applyHomeBannerValues(list[idx], input.values, input.changed, input.lang, null, input.nowIso);
      // 화면이 읽은 판 번호 그대로 — 그 사이 다른 저장이 있으면 409(stale_revision)
      const r = await call(
        homeLayoutPut,
        sub(ctx.req, "/api/admin/home-layout", "PUT", {
          config: { ...layout.config, banners: next },
          expectedRevision: (input.source.native.revision as string | null | undefined) ?? null,
        })
      );
      return r.ok ? { ok: true, kind: "home_banner", id: input.source.id } : failOf(r);
    },
  };
}

/* ───────── 내정보 배너 ───────── */

function myBannerWriter(ctx: AdsFormWriterContext) {
  return {
    async create(input: AdsFormCreateInput): Promise<AdsFormSaveResult> {
      const list = await call(myBannersGet, sub(ctx.req, "/api/admin/banners", "GET"));
      const prios = Array.isArray(list.body.banners)
        ? (list.body.banners as Array<{ priority?: unknown; status?: unknown }>)
            .filter((b) => !["hidden", "expired"].includes(String(b.status ?? "")))
            .map((b) => Number(b.priority ?? 0))
        : [];
      // 내정보 배너 priority = 작은 숫자 먼저
      const priority = adsFormOrderNumber("asc", prios, input.values.order);
      const r = await call(
        myBannerPost,
        sub(ctx.req, "/api/admin/banners", "POST", myBannerBody(input.values, "all", input.intent, input.nowIso, priority))
      );
      const id = String((r.body.banner as { id?: unknown } | undefined)?.id ?? "");
      if (!r.ok || !id) return failOf(r);
      return { ok: true, kind: "my_banner", id };
    },
    async edit(input: AdsFormEditInput): Promise<AdsFormSaveResult> {
      const id = input.source.id;
      const r = await call(
        myBannerPatch,
        sub(ctx.req, `/api/admin/banners/${encodeURIComponent(id)}`, "PATCH", myBannerBody(input.values, input.changed, null, input.nowIso, null)),
        { id }
      );
      return r.ok ? { ok: true, kind: "my_banner", id } : failOf(r);
    },
  };
}

/* ───────── 이벤트 배너 (상단 큰 그림 · 이벤트 배포의 배너 채널) ───────── */

function eventHeroWriter(ctx: AdsFormWriterContext) {
  const save = async (eventId: string, body: Record<string, unknown>) => {
    const r = await call(
      eventDistributionPut,
      sub(ctx.req, `/api/admin/platform-events/${encodeURIComponent(eventId)}/distribution`, "PUT", body),
      { eventId }
    );
    const rows = Array.isArray(r.body.rows) ? (r.body.rows as Array<{ id?: unknown; channel?: unknown }>) : [];
    const id = String(rows.find((x) => String(x.channel ?? "") === "banner")?.id ?? "");
    return { r, id };
  };
  return {
    async create(input: AdsFormCreateInput): Promise<AdsFormSaveResult> {
      const eventId = input.values.eventId.trim();
      // 이벤트 1개 = 배너 1장 (배포 표 content+channel 고유) — 이미 있으면 덮어쓰지 않고 알린다
      const { data: existing, error: exErr } = await ctx.sb
        .from("platform_promotion_distributions")
        .select("id")
        .eq("content_id", eventId)
        .eq("channel", "banner")
        .limit(1);
      if (exErr) return fail("read_failed", 500);
      if ((existing ?? []).length > 0) return fail("event_banner_exists", 409);
      const { r, id } = await save(eventId, eventHeroBody(input.values, { intent: input.intent }));
      if (!r.ok || !id) return failOf(r);
      return { ok: true, kind: "event_hero", id };
    },
    async edit(input: AdsFormEditInput): Promise<AdsFormSaveResult> {
      const native = input.source.native;
      const eventId = String(native.eventId ?? "");
      if (!eventId) return fail("event_not_found", 404);
      const original = {
        enabled: native.enabled === true,
        config: native.config && typeof native.config === "object" ? (native.config as Record<string, unknown>) : {},
      };
      const { r } = await save(eventId, eventHeroBody(input.values, { changed: input.changed, original }));
      return r.ok ? { ok: true, kind: "event_hero", id: input.source.id } : failOf(r);
    },
  };
}

/** 종류 → 쓰기 함수 (기존 경로) */
export function createAdsFormWriters(ctx: AdsFormWriterContext): AdsFormWriters {
  return {
    feed_community: feedWriter(ctx, "community"),
    feed_trade: feedWriter(ctx, "trade"),
    feed_member: feedMemberWriter(ctx),
    promotion: promotionWriter(ctx),
    delivery_banner: deliveryWriter(ctx, "banner"),
    delivery_sponsored: deliveryWriter(ctx, "store_sponsored"),
    popup: popupWriter(ctx, "popup"),
    ptr: popupWriter(ctx, "ptr"),
    intro: introWriter(ctx),
    home_banner: homeBannerWriter(ctx),
    my_banner: myBannerWriter(ctx),
    event_hero: eventHeroWriter(ctx),
  };
}
