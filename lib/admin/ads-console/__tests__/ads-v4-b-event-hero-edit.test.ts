/**
 * 광고 설계 v4 — 이벤트 배너(상단 큰 그림) 등록·수정 결함 (독립 감사 4a·4b·4c) 동작 시험.
 * 4a 정보공유 위 배너를 수정하면 마켓 홈으로 옮겨지던 결함 (위치를 빼고 설정을 통째로 바꿈)
 * 4b 일시중지한 배너를 수정하면 다시 켜지던 결함
 * 4c 앱이 배너 기간을 읽지 않는데 폼이 예약·기간을 받던 결함 → 이벤트 기간을 따른다
 * 저장 본문은 앱 읽기 함수(`loadActiveEventHeroBanners`)에 그대로 넣어 고객 화면에 어디에 나오는지까지 본다.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  adsFormChangedFields,
  adsFormCopyDefaultIntent,
  adsFormEditableFields,
  adsFormFieldsFor,
  adsFormProblems,
  adsFormSpotPreset,
  adsFormSupportsDraft,
  adsFormSupportsSchedule,
  sanitizeAdsFormValues,
  type AdsFormValues,
} from "@/lib/admin/ads-console/new-kinds";
import { dispatchAdsFormCreate, type AdsFormWriters } from "@/lib/admin/ads-console/server/update-dispatch";
import { eventHeroBody } from "@/lib/admin/ads-console/server/update-payloads";
import { eventHeroValuesOf } from "@/lib/admin/ads-console/server/update-source-map";
import { loadActiveEventHeroBanners } from "@/lib/platform-promotion-distribution/load-active-event-hero-banners";

const NOW = "2026-12-01T06:00:00.000Z";
const IMG_OLD = "https://x.supabase.co/storage/v1/object/public/old.png";
const IMG_NEW = "https://x.supabase.co/storage/v1/object/public/new.png";

/** 운영에 있는 정보공유 위 이벤트 배너 (배포 표 행) */
const communityRow = {
  content_id: "ev1",
  enabled: true,
  config: {
    presentation: "HERO_BANNER",
    placement: "COMMUNITY_HOME",
    domain: "community",
    imageUrl: IMG_OLD,
    headline: "Year-end event",
    name: "Year-end banner",
  } as Record<string, unknown>,
};

/** 앱 읽기 함수용 가짜 DB — 배포 표 1행 + 공개 중인 이벤트 1개 */
function fakeSb(dist: { enabled: boolean; config: Record<string, unknown> }) {
  const distRow = {
    id: "d1",
    content_type: "platform_event",
    content_id: "ev1",
    channel: "banner",
    enabled: dist.enabled,
    status: "configured",
    channel_ref_type: null,
    channel_ref_id: null,
    config: dist.config,
    created_at: NOW,
    updated_at: NOW,
  };
  const eventRow = { id: "ev1", title: "Year-end", status: "published", starts_at: "2026-11-01T00:00:00Z", ends_at: "2027-01-31T00:00:00Z" };
  const from = (table: string) => {
    const filters: Array<(r: Record<string, unknown>) => boolean> = [];
    const rows = table === "platform_promotion_distributions" ? [distRow] : [eventRow];
    const q = {
      select: () => q,
      eq: (col: string, v: unknown) => {
        filters.push((r) => r[col] === v);
        return q;
      },
      in: (col: string, vs: unknown[]) => {
        filters.push((r) => vs.includes(r[col]));
        return q;
      },
      then: (res: (v: { data: unknown[]; error: null }) => unknown) =>
        res({ data: rows.filter((r) => filters.every((f) => f(r as Record<string, unknown>))), error: null }),
    };
    return q;
  };
  return { from } as unknown as Parameters<typeof loadActiveEventHeroBanners>[0];
}

/** 저장 본문 → 저장될 행 (saveEventDistribution 이 banner 설정·켜짐을 그대로 저장) */
function stored(body: Record<string, unknown>) {
  return {
    enabled: (body.toggles as { banner: boolean }).banner,
    config: body.banner as Record<string, unknown>,
  };
}

async function shownAt(dist: { enabled: boolean; config: Record<string, unknown> }) {
  const sb = fakeSb(dist);
  const trade = await loadActiveEventHeroBanners(sb, { placement: "TRADE_HOME" });
  const community = await loadActiveEventHeroBanners(sb, { placement: "COMMUNITY_HOME" });
  return { trade: trade.map((b) => b.imageUrl), community: community.map((b) => b.imageUrl) };
}

function editBody(row: typeof communityRow, after: (v: AdsFormValues) => AdsFormValues) {
  const before = eventHeroValuesOf(row);
  const next = after({ ...before, image: { ...before.image } });
  const changed = adsFormChangedFields(before, next, adsFormEditableFields("event_hero", "operator", null));
  return { changed, body: eventHeroBody(next, { changed, original: { enabled: row.enabled, config: row.config } }) };
}

describe("4a 위치 — 수정해도 자리를 옮기지 않는다", () => {
  it("정보공유 위 배너의 그림만 바꾸면 앱에서 여전히 정보공유 위에 새 그림으로 나온다", async () => {
    expect(await shownAt(communityRow)).toEqual({ trade: [], community: [IMG_OLD] });
    const { changed, body } = editBody(communityRow, (v) => ({ ...v, image: { mainUrl: IMG_NEW } }));
    expect(changed).toEqual(["image"]);
    expect(await shownAt(stored(body))).toEqual({ trade: [], community: [IMG_NEW] });
  });

  it("바뀌지 않은 원래 설정값(도메인·제목·이름)은 그대로 남는다", () => {
    const { body } = editBody(communityRow, (v) => ({ ...v, image: { mainUrl: IMG_NEW } }));
    expect(body.banner).toEqual({ ...communityRow.config, imageUrl: IMG_NEW });
  });

  it("폼에 위치 칸이 있고, 위치를 바꾸면 그 자리로 옮겨진다", async () => {
    expect(adsFormFieldsFor("event_hero")).toContain("eventPlacement");
    expect(adsFormEditableFields("event_hero", "operator", null)).toContain("eventPlacement");
    expect(eventHeroValuesOf(communityRow).eventPlacement).toBe("COMMUNITY_HOME");
    const { changed, body } = editBody(communityRow, (v) => ({ ...v, eventPlacement: "TRADE_HOME" }));
    expect(changed).toEqual(["eventPlacement"]);
    expect(await shownAt(stored(body))).toEqual({ trade: [IMG_OLD], community: [] });
  });

  it("등록: 고른 위치로 저장된다 (정보공유 위)", async () => {
    const v = { ...sanitizeAdsFormValues({ name: "N", eventId: "ev1", eventPlacement: "COMMUNITY_HOME", image: { mainUrl: IMG_NEW } }) };
    const body = eventHeroBody(v, { intent: "start" });
    expect(await shownAt(stored(body))).toEqual({ trade: [], community: [IMG_NEW] });
  });
});

describe("4b 켜짐 — 수정은 일시중지를 풀지 않는다", () => {
  it("일시중지(꺼짐) 배너의 그림을 바꿔도 꺼진 채로 남고 앱에 나오지 않는다", async () => {
    const paused = { ...communityRow, enabled: false };
    const { body } = editBody(paused, (v) => ({ ...v, image: { mainUrl: IMG_NEW } }));
    expect((body.toggles as { banner: boolean }).banner).toBe(false);
    expect(await shownAt(stored(body))).toEqual({ trade: [], community: [] });
  });

  it("켜진 배너는 켜진 채로 남는다", () => {
    const { body } = editBody(communityRow, (v) => ({ ...v, name: "Renamed" }));
    expect((body.toggles as { banner: boolean }).banner).toBe(true);
  });

  it("등록 초안 = 꺼진 채 저장 · 노출 시작 = 켜기", () => {
    const v = sanitizeAdsFormValues({ name: "N", eventId: "ev1", image: { mainUrl: IMG_NEW } });
    expect((eventHeroBody(v, { intent: "draft" }).toggles as { banner: boolean }).banner).toBe(false);
    expect((eventHeroBody(v, { intent: "start" }).toggles as { banner: boolean }).banner).toBe(true);
  });
});

describe("4c 기간 — 이벤트 배너는 이벤트 기간을 따른다", () => {
  it("앱은 배너 설정의 기간을 읽지 않는다 (지난 종료일이어도 이벤트 기간 안이면 나온다)", async () => {
    const withPastEnd = { enabled: true, config: { ...communityRow.config, endAt: "2026-01-01T00:00:00Z" } };
    expect((await shownAt(withPastEnd)).community).toEqual([IMG_OLD]);
  });

  it("폼에 기간 칸이 없고, 예약 저장을 받지 않는다", async () => {
    expect(adsFormFieldsFor("event_hero")).not.toContain("period");
    expect(adsFormSupportsSchedule("event_hero")).toBe(false);
    expect(adsFormSupportsDraft("event_hero")).toBe(true);
    const preset = adsFormSpotPreset("app_event_banner")!;
    const create = vi.fn(async () => ({ ok: true as const, kind: "event_hero" as const, id: "d1" }));
    const writers: AdsFormWriters = { event_hero: { create } };
    const v = sanitizeAdsFormValues({ name: "N", eventId: "ev1", image: { mainUrl: IMG_NEW } });
    const out = await dispatchAdsFormCreate(
      { mode: "create", formKind: "event_hero", preset, values: v, intent: "schedule", reason: "", lang: "ko", nowIso: NOW },
      writers
    );
    expect(out).toMatchObject({ ok: false, error: "schedule_not_supported", status: 400 });
    expect(create).not.toHaveBeenCalled();
  });

  it("노출 시작에 종료일을 요구하지 않는다 (기간 칸 없음)", () => {
    const v = sanitizeAdsFormValues({ name: "N", eventId: "ev1", image: { mainUrl: IMG_NEW } });
    expect(adsFormProblems("event_hero", v, "start", adsFormFieldsFor("event_hero"))).toEqual([]);
  });

  it("복사 기본 저장 = 초안 (예약 아님)", () => {
    expect(adsFormCopyDefaultIntent("event_hero")).toBe("draft");
    expect(adsFormCopyDefaultIntent("delivery_banner")).toBe("schedule");
  });

  it("저장 본문에 기간을 쓰지 않는다 — 등록은 기간 없음 · 수정은 원래 값을 건드리지 않음", () => {
    const v = sanitizeAdsFormValues({ name: "N", eventId: "ev1", image: { mainUrl: IMG_NEW }, startAt: "2026-12-05T00:00", endAt: "2026-12-31T23:59" });
    const created = eventHeroBody(v, { intent: "start" }).banner as Record<string, unknown>;
    expect(created).not.toHaveProperty("startAt");
    expect(created).not.toHaveProperty("endAt");
    const legacy = { ...communityRow, config: { ...communityRow.config, endAt: "2026-12-20T00:00:00Z" } };
    const { body } = editBody(legacy, (x) => ({ ...x, image: { mainUrl: IMG_NEW }, endAt: "2027-03-01T00:00" }));
    expect((body.banner as Record<string, unknown>).endAt).toBe("2026-12-20T00:00:00Z");
  });
});
