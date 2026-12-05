/**
 * 광고 설계 v4 — 등록·수정·복사 폼 (worker B · plan-v4 §5-1 · §6-3 · §6-5) 동작 시험.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";

vi.mock("server-only", () => ({}));

import {
  adsFormChangedFields,
  adsFormCopyDefaultIntent,
  adsFormCopyValues,
  adsFormDiff,
  adsFormEditableFields,
  adsFormFieldsFor,
  adsFormKindOfConsoleKind,
  adsFormLinkTypesFor,
  adsFormOrderNumber,
  adsFormProblems,
  adsFormSpotFromLegacySlug,
  adsFormSpotPreset,
  initialAdsFormValues,
  parseAdsFormCopyFrom,
  sanitizeAdsFormValues,
  type AdsFormValues,
} from "@/lib/admin/ads-console/new-kinds";
import { PLACEMENT_SPOTS } from "@/lib/admin/ads-console/placements/placement-registry";
import {
  dispatchAdsFormCreate,
  dispatchAdsFormEdit,
  adsFormFingerprint,
  type AdsFormSource,
  type AdsFormWriters,
} from "@/lib/admin/ads-console/server/update-dispatch";
import {
  applyHomeBannerValues,
  deliveryPatchOps,
  feedCreateBody,
  feedMemberPatchBodies,
  insertHomeBanner,
  isoToPhtLocal,
  memberExtendDays,
  phtLocalToIso,
  popupPatchBody,
  popupTransitionBody,
} from "@/lib/admin/ads-console/server/update-payloads";
import { feedValuesOf, popupValuesOf, deliveryValuesOf } from "@/lib/admin/ads-console/server/update-source-map";
import { isOwnStoragePublicUrl } from "@/lib/admin/ads-console/server/update-image";

const NOW = "2026-12-01T06:00:00.000Z"; // 14:00 PHT
const suffix = (n: string) => `${n} copy`;

function filled(kind: Parameters<typeof initialAdsFormValues>[0], patch: Partial<AdsFormValues> = {}): AdsFormValues {
  return {
    ...initialAdsFormValues(kind),
    name: "Ad A",
    image: { mainUrl: "https://x.supabase.co/storage/v1/object/public/a.png", wideAnchor: "center" },
    logo: { mainUrl: "https://x.supabase.co/storage/v1/object/public/logo.png" },
    link: { type: "internal_page", value: "/stores" },
    startAt: "2026-12-05T00:00",
    endAt: "2026-12-31T23:59",
    eventId: "ev1",
    targetTopicSlug: "food",
    targetCategoryId: "cat1",
    ...patch,
  };
}

describe("자리 → 폼 칸 (6-5 표)", () => {
  it("C 자리 목록의 운영 등록 자리는 모두 폼이 있고, 상위노출·매장 홍보는 없다 (검색 상단 = 디픽 감사 A5 운영 등록)", () => {
    const withForm = PLACEMENT_SPOTS.filter((s) => adsFormSpotPreset(s.key)).map((s) => s.key);
    expect(withForm).toEqual([
      "community_feed_all",
      "community_feed_topic",
      "trade_feed_home",
      "trade_feed_category",
      "dipick_home_hero",
      "dipick_home_middle",
      "dipick_category_top",
      "dipick_search_top",
      "app_popup",
      "app_ptr",
      "app_intro",
      "app_home_banner",
      "app_my_banner",
      "app_event_banner",
    ]);
  });

  it("주제·카테고리·업종 칸은 그 자리에서만", () => {
    const all = adsFormFieldsFor("feed_community", adsFormSpotPreset("community_feed_all"));
    const topic = adsFormFieldsFor("feed_community", adsFormSpotPreset("community_feed_topic"));
    expect(all).not.toContain("topic");
    expect(topic).toContain("topic");
    expect(adsFormFieldsFor("feed_trade", adsFormSpotPreset("trade_feed_category"))).toContain("category");
    expect(adsFormFieldsFor("delivery_banner", adsFormSpotPreset("dipick_home_hero"))).not.toContain("dipickCategory");
    expect(adsFormFieldsFor("delivery_banner", adsFormSpotPreset("dipick_category_top"))).toContain("dipickCategory");
  });

  it("팝업·당김·인트로·홈 배너·이벤트 배너 전용 칸", () => {
    expect(adsFormFieldsFor("popup")).toEqual(expect.arrayContaining(["surfaces", "popupText", "frequency", "required", "order"]));
    expect(adsFormFieldsFor("ptr")).toEqual(expect.arrayContaining(["surfaces", "logo", "audience", "order"]));
    expect(adsFormFieldsFor("intro")).toEqual(expect.arrayContaining(["introKind", "background", "seconds", "link", "order"]));
    expect(adsFormFieldsFor("home_banner")).toEqual(expect.arrayContaining(["ratio", "copy", "link", "order"]));
    expect(adsFormFieldsFor("home_banner")).not.toContain("name");
    expect(adsFormFieldsFor("event_hero")).toContain("event");
    expect(adsFormFieldsFor("event_hero")).not.toContain("link");
    // 피드 배너는 무작위 자리 → 순서 칸 없음
    expect(adsFormFieldsFor("feed_community")).not.toContain("order");
  });

  it("이벤트 인라인(feed_event)은 등록·복사 종류가 아니다 (7-11)", () => {
    expect(adsFormKindOfConsoleKind("feed_event")).toBeNull();
    expect(parseAdsFormCopyFrom("feed_event:abc")).toBeNull();
    expect(parseAdsFormCopyFrom("feed_admin:abc")).toEqual({ kind: "feed_admin", id: "abc" });
    expect(parseAdsFormCopyFrom("feed_member:abc")).toBeNull(); // 회원 광고는 복사 없음
    expect(parseAdsFormCopyFrom("popup_admin:x/y")).toBeNull();
  });

  it("옛 등록 주소 종류 → 자리", () => {
    expect(adsFormSpotFromLegacySlug("feed_community")).toBe("community_feed_all");
    expect(adsFormSpotFromLegacySlug("event_banner")).toBe("app_event_banner");
    expect(adsFormSpotFromLegacySlug("boost")).toBeNull();
  });
});

describe("수정 칸 (돈 낸 광고 제한)", () => {
  it("회원 피드 = 그림·연결·기간 · 상위노출·매장 홍보 = 기간", () => {
    expect(adsFormEditableFields("feed_member", "member")).toEqual(["image", "link", "period"]);
    expect(adsFormEditableFields("promotion", "member")).toEqual(["period"]);
    expect(adsFormEditableFields("delivery_sponsored", "store")).toEqual(["period"]);
  });
  it("매장 DIPICK 배너는 나오는 곳·이름을 못 바꾸고, 인트로 그림은 수정 경로가 없다", () => {
    expect(adsFormEditableFields("delivery_banner", "store")).toEqual(["image", "headline", "link", "period"]);
    expect(adsFormEditableFields("intro", "operator")).not.toContain("image");
    expect(adsFormEditableFields("popup", "operator")).not.toContain("order");
  });
});

describe("검사", () => {
  it("노출하는 저장은 종료 필수 · 예약은 시작 필수 · 초안은 기간 비워도 됨", () => {
    const v = filled("feed_community", { startAt: "", endAt: "" });
    const f = adsFormFieldsFor("feed_community");
    expect(adsFormProblems("feed_community", v, "draft", f)).toEqual([]);
    expect(adsFormProblems("feed_community", v, "start", f)).toContain("end_required");
    expect(adsFormProblems("feed_community", v, "schedule", f)).toEqual(expect.arrayContaining(["start_required", "end_required"]));
  });
  it("마켓은 「연결 없음」 거절 · 정보공유는 허용", () => {
    const none = { type: "none" as const, value: "" };
    expect(adsFormProblems("feed_trade", filled("feed_trade", { link: none }), "draft", ["link"])).toContain("link_required");
    expect(adsFormProblems("feed_community", filled("feed_community", { link: none }), "draft", ["link"])).toEqual([]);
  });
});

describe("복사 처음 값", () => {
  const campaign = {
    name: "PH 전당포",
    domain: "community",
    placement: "COMMUNITY_TOPIC",
    targetTopicSlug: "food",
    startAt: "2026-11-30T14:41:00.000Z",
    endAt: "2026-12-14T14:41:00.000Z",
    destinationType: "none",
    destinationId: "",
    destinationUrl: "",
    slides: [
      { sortOrder: 2, imageUrl: "https://b/2.png" },
      { sortOrder: 1, imageUrl: "https://b/1.png", imageUrlWide: "https://b/1w.png", wideAnchor: "top" },
    ],
  };
  it("피드 원본 → 폼 값 (그림 첫 장 · 넓은 그림·띠 위치 · 주제 · 연결 없음 · PHT 기간)", () => {
    const m = feedValuesOf(campaign);
    expect(m.formKind).toBe("feed_community");
    expect(m.preset.feedPlacement).toBe("COMMUNITY_TOPIC");
    expect(m.values.image).toEqual({ mainUrl: "https://b/1.png", wideUrl: "https://b/1w.png", wideAnchor: "top" });
    expect(m.values.link).toEqual({ type: "none", value: "" });
    expect(m.values.targetTopicSlug).toBe("food");
    expect(m.values.startAt).toBe("2026-11-30T22:41");
  });
  it("복사본 = 이름 + 복사본 · 기간 비움 · 순서 맨 뒤 · 그림·연결 그대로", () => {
    const src = feedValuesOf(campaign).values;
    const c = adsFormCopyValues({ ...src, order: "first" }, suffix);
    expect(c.name).toBe("PH 전당포 copy");
    expect(c.startAt).toBe("");
    expect(c.endAt).toBe("");
    expect(c.order).toBe("last");
    expect(c.image).toEqual(src.image);
    expect(c.image).not.toBe(src.image); // 원본 객체를 같이 고치지 않음
  });
  it("기본 저장 = 초안, 초안 없는 자리(DIPICK)는 예약 · 이벤트 배너 초안 = 꺼진 채 저장", () => {
    expect(adsFormCopyDefaultIntent("popup")).toBe("draft");
    expect(adsFormCopyDefaultIntent("delivery_banner")).toBe("schedule");
    expect(adsFormCopyDefaultIntent("event_hero")).toBe("draft");
  });
  it("당김 원본: 태블릿 띠 = 그림 · 휴대폰 띠 = 선택 그림 · 로고", () => {
    const m = popupValuesOf({
      presentationType: "ptr_reveal",
      ptrBands: [
        { variant: "default", imageUrl: "p.png" },
        { variant: "tablet", imageUrl: "t.png" },
        { variant: "logo", imageUrl: "l.png" },
      ],
      audienceMode: "allowlist",
      audienceUserIds: ["u1", "u2"],
    });
    expect(m.formKind).toBe("ptr");
    expect(m.values.image.mainUrl).toBe("t.png");
    expect(m.values.image.wideUrl).toBe("p.png");
    expect(m.values.logo.mainUrl).toBe("l.png");
    expect(m.values.audienceUserIds).toBe("u1\nu2");
  });
  it("DIPICK 원본: 매장 연결 · 매장 광고는 자리 고정 값 유지", () => {
    const m = deliveryValuesOf(
      { productKind: "banner", inventoryKeys: ["STORES_HOME_HERO"], ctaHref: "/stores/kimchi", storeSlug: "kimchi", storeId: "s1", storeName: "Kimchi" },
      { assetPath: "https://a/x.png", headline: "H" }
    );
    expect(m.preset?.inventoryKey).toBe("STORES_HOME_HERO");
    expect(m.values.link).toEqual({ type: "store", value: "kimchi", storeId: "s1", storeName: "Kimchi" });
    expect(m.values.image.mainUrl).toBe("https://a/x.png");
  });
});

describe("수정 전 → 후", () => {
  it("바뀐 칸만 · 고칠 수 있는 칸 안에서", () => {
    const before = filled("popup");
    const after = { ...before, name: "Ad B", endAt: "2027-01-05T10:00", required: true };
    const d = adsFormDiff(before, after, ["name", "period"]);
    expect(d).toEqual([
      { field: "name", before: "Ad A", after: "Ad B" },
      { field: "period", before: "2026-12-05 00:00 ~ 2026-12-31 23:59", after: "2026-12-05 00:00 ~ 2027-01-05 10:00" },
    ]);
    expect(adsFormChangedFields(before, after, adsFormFieldsFor("popup"))).toEqual(["name", "required", "period"]);
  });
  it("확인창 줄 · 돈 낸 광고 기간 수정은 사유 단계(연장)", async () => {
    const { adsEditConfirmLines, adsEditConfirmAction } = await import("@/components/admin/ads-console/form/AdsConsoleEditPanel");
    const lines = adsEditConfirmLines(
      [{ field: "link", before: "", after: "store:kimchi" }],
      (f) => f.toUpperCase(),
      "(none)",
      (p) => `${p.field}: ${p.before} → ${p.after}`
    );
    expect(lines).toEqual(["LINK: (none) → store:kimchi"]);
    expect(adsEditConfirmAction("feed_member", [{ field: "period", before: "a", after: "b" }])).toBe("extend");
    expect(adsEditConfirmAction("popup", [{ field: "period", before: "a", after: "b" }])).toBe("save");
  });
});

describe("분배 — 종류마다 기존 경로 쓰기 함수 (가짜)", () => {
  let calls: string[];
  let writers: AdsFormWriters;
  beforeEach(() => {
    calls = [];
    const mk = (name: string) => ({
      create: vi.fn(async () => {
        calls.push(`${name}.create`);
        return { ok: true as const, kind: "feed_admin" as const, id: "new1" };
      }),
      edit: vi.fn(async () => {
        calls.push(`${name}.edit`);
        return { ok: true as const, kind: "feed_admin" as const, id: "e1" };
      }),
    });
    writers = {
      feed_community: mk("feed_community"),
      feed_trade: mk("feed_trade"),
      delivery_banner: mk("delivery"),
      popup: mk("popup"),
      ptr: mk("ptr"),
      intro: mk("intro"),
      home_banner: mk("home"),
      my_banner: mk("my"),
      event_hero: mk("event"),
      feed_member: mk("member"),
      promotion: mk("promotion"),
    };
  });

  it.each([
    ["community_feed_topic", "feed_community.create"],
    ["trade_feed_home", "feed_trade.create"],
    ["dipick_home_middle", "delivery.create"],
    ["app_popup", "popup.create"],
    ["app_ptr", "ptr.create"],
    ["app_intro", "intro.create"],
    ["app_home_banner", "home.create"],
    ["app_my_banner", "my.create"],
    ["app_event_banner", "event.create"],
  ])("자리 %s → %s", async (spot, expected) => {
    const preset = adsFormSpotPreset(spot)!;
    const out = await dispatchAdsFormCreate(
      { mode: "create", formKind: preset.formKind, preset, values: filled(preset.formKind, { title: "T" }), intent: "start", reason: "", lang: "ko", nowIso: NOW },
      writers
    );
    expect(out.ok).toBe(true);
    expect(calls).toEqual([expected]);
  });

  it("초안 없는 자리의 초안 저장 · 빈 칸은 쓰기 함수를 부르지 않는다", async () => {
    const p = adsFormSpotPreset("dipick_home_hero")!;
    const draft = await dispatchAdsFormCreate(
      { mode: "create", formKind: p.formKind, preset: p, values: filled(p.formKind), intent: "draft", reason: "", lang: "ko", nowIso: NOW },
      writers
    );
    expect(draft).toMatchObject({ ok: false, error: "draft_not_supported", status: 400 });
    const pp = adsFormSpotPreset("app_popup")!;
    const empty = await dispatchAdsFormCreate(
      { mode: "create", formKind: pp.formKind, preset: pp, values: initialAdsFormValues("popup"), intent: "start", reason: "", lang: "ko", nowIso: NOW },
      writers
    );
    expect(empty).toMatchObject({ ok: false, error: "invalid_input" });
    expect(calls).toEqual([]);
  });

  const source = (formKind: AdsFormSource["formKind"], advertiserClass: AdsFormSource["advertiserClass"], values: AdsFormValues): AdsFormSource => ({
    consoleKind: "feed_admin",
    id: "c1",
    formKind,
    advertiserClass,
    preset: null,
    values,
    revision: adsFormFingerprint("2026-12-01T00:00:00Z", values),
    native: {},
  });

  it("수정: 판이 다르면 409 · 쓰기 함수 안 부름 (덮어쓰기 없음)", async () => {
    const v = filled("popup");
    const out = await dispatchAdsFormEdit(
      { mode: "edit", source: source("popup", "operator", v), expectedRevision: "old", values: { ...v, name: "x" }, changed: ["name"], reason: "", lang: "ko", nowIso: NOW },
      writers
    );
    expect(out).toMatchObject({ ok: false, error: "stale_revision", status: 409 });
    expect(calls).toEqual([]);
  });

  it("수정: 회원 피드의 이름·나오는 곳은 거절, 그림은 회원 쓰기 함수로", async () => {
    const v = filled("feed_member");
    const src = source("feed_member", "member", v);
    const bad = await dispatchAdsFormEdit(
      { mode: "edit", source: src, expectedRevision: src.revision, values: { ...v, name: "x" }, changed: ["name"], reason: "", lang: "ko", nowIso: NOW },
      writers
    );
    expect(bad).toMatchObject({ ok: false, error: "field_not_editable" });
    const ok = await dispatchAdsFormEdit(
      { mode: "edit", source: src, expectedRevision: src.revision, values: { ...v, image: { mainUrl: "https://n.png" } }, changed: ["image"], reason: "", lang: "ko", nowIso: NOW },
      writers
    );
    expect(ok.ok).toBe(true);
    expect(calls).toEqual(["member.edit"]);
  });

  it("수정: 종료를 지우면 거절", async () => {
    const v = filled("popup");
    const src = source("popup", "operator", v);
    const out = await dispatchAdsFormEdit(
      { mode: "edit", source: src, expectedRevision: src.revision, values: { ...v, endAt: "" }, changed: ["period"], reason: "", lang: "ko", nowIso: NOW },
      writers
    );
    expect(out).toMatchObject({ ok: false, error: "invalid_input", problems: ["end_required"] });
  });
});

describe("기존 API 본문 (값 옮기기만)", () => {
  it("PHT ↔ UTC", () => {
    expect(phtLocalToIso("2026-12-05T00:00")).toBe("2026-12-04T16:00:00.000Z");
    expect(isoToPhtLocal("2026-12-04T16:00:00.000Z")).toBe("2026-12-05T00:00");
    expect(phtLocalToIso("bad")).toBeNull();
  });
  it("피드 등록: 초안 = draft · 노출 시작 + 미래 시작 = 지금 · 정보공유만 넓은 그림·띠 위치", () => {
    const p = adsFormSpotPreset("community_feed_topic")!;
    const v = filled("feed_community", { image: { mainUrl: "m", wideUrl: "w", wideAnchor: "bottom" } });
    const draft = feedCreateBody("community", p, v, "draft", NOW);
    expect(draft).toMatchObject({ status: "draft", placement: "COMMUNITY_TOPIC", targetTopicSlug: "food", startAt: "2026-12-04T16:00:00.000Z" });
    const start = feedCreateBody("community", p, v, "start", NOW);
    expect(start).toMatchObject({ status: "active", startAt: NOW, destinationType: "internal_page", destinationUrl: "/stores" });
    expect((start.slides as Array<Record<string, unknown>>)[0]).toMatchObject({ imageUrl: "m", imageUrlWide: "w", wideAnchor: "bottom" });
    const trade = feedCreateBody("trade", adsFormSpotPreset("trade_feed_home")!, v, "draft", NOW);
    expect((trade.slides as Array<Record<string, unknown>>)[0]).toMatchObject({ imageUrlWide: "" });
  });
  it("회원 기간 = 끝 늦추기만 (보상 연장 일수)", () => {
    const b = { startAt: "2026-12-01T10:00", endAt: "2026-12-08T10:00" };
    expect(memberExtendDays(b, { ...b, endAt: "2026-12-10T09:00" })).toEqual({ ok: true, days: 2 });
    expect(memberExtendDays(b, { ...b, endAt: "2026-12-07T10:00" })).toEqual({ ok: false, error: "member_end_shorten" });
    expect(memberExtendDays(b, { ...b, startAt: "2026-12-02T10:00" })).toEqual({ ok: false, error: "member_start_locked" });
    const before = filled("feed_member", b);
    const out = feedMemberPatchBodies(before, { ...before, endAt: "2026-12-10T10:00", link: { type: "none", value: "" } }, ["link", "period"], "reason ok");
    expect(out).toEqual({
      ok: true,
      bodies: [
        { action: "update", destinationType: "none", destinationId: "", destinationUrl: "" },
        { action: "extend_compensation", requestedDays: 2, reason: "reason ok", fault: "operator" },
      ],
    });
  });
  it("DIPICK 수정 op 순서: 그림 → 연결 → 기간", () => {
    const ops = deliveryPatchOps("banner", filled("delivery_banner"), ["period", "link", "image"], "r");
    expect(ops.map((o) => o.op)).toEqual(["replace_creative", "destination", "schedule"]);
    expect(deliveryPatchOps("store_sponsored", filled("delivery_banner"), ["image", "period"], "r").map((o) => o.op)).toEqual(["schedule"]);
  });
  it("팝업: 필수 = mandatory · 노출 시작 = 승인+켜기 · 초안 = 승인 없음", () => {
    expect(popupPatchBody("popup", filled("popup", { required: true }), "all", 7)).toMatchObject({ queueClass: "mandatory", priority: 7 });
    expect(popupPatchBody("ptr", filled("ptr", { audienceMode: "allowlist", audienceUserIds: "a, b\nc" }), ["audience"], null)).toEqual({
      audienceMode: "allowlist",
      audienceUserIds: ["a", "b", "c"],
    });
    expect(popupTransitionBody("start", "r")).toEqual({ action: "approve", activate: true, reason: "r" });
    expect(popupTransitionBody("schedule", "r")).toEqual({ action: "approve", schedule: true, reason: "r" });
    expect(popupTransitionBody("draft", "r")).toBeNull();
  });
  it("순서 「위가 먼저」 → 표마다 숫자 방향", () => {
    expect(adsFormOrderNumber("desc", [3, 10], "first")).toBe(11); // 팝업·당김: 큰 숫자 먼저
    expect(adsFormOrderNumber("desc", [3, 10], "last")).toBe(2);
    expect(adsFormOrderNumber("asc", [3, 10], "first")).toBe(2); // 인트로·내정보 배너: 작은 숫자 먼저
    expect(adsFormOrderNumber("asc", [], "first")).toBe(0);
    expect(insertHomeBanner(["a", "b"], "n", "first")).toEqual(["n", "a", "b"]);
  });
  it("홈 배너: 다른 칸은 그대로 · 빈 다른 언어 제목은 같은 글로", () => {
    const b = {
      id: "b1",
      imageUrl: "old",
      ratio: "16:9",
      title: { ko: "옛", en: "" },
      titleMarked: { ko: "{옛}", en: "" },
      body: { ko: "", en: "" },
      href: "/",
      visible: true,
      startsAt: "",
      endsAt: "",
      audience: "member",
    };
    const v = filled("home_banner", { title: "New", body: "Body", link: { type: "internal_page", value: "/stores" } });
    const next = applyHomeBannerValues(b, v, ["copy", "link"], "en", null, NOW);
    expect(next.title).toEqual({ ko: "옛", en: "New" });
    expect(next.href).toBe("/stores");
    expect(next.imageUrl).toBe("old");
    expect(next.audience).toBe("member");
    expect(next.visible).toBe(true);
  });
  it("받은 값 정리: 모르는 연결·틀린 시각·http 아닌 그림은 버림", () => {
    const v = sanitizeAdsFormValues({ link: { type: "evil", value: "x" }, startAt: "2026-12-01", image: { mainUrl: "javascript:1" }, order: "first" });
    expect(v.link.type).toBe("internal_page");
    expect(v.startAt).toBe("");
    expect(v.image.mainUrl).toBeNull();
    expect(v.order).toBe("first");
  });
  it("서버는 우리 저장소 공개 주소만 다시 읽는다", () => {
    const base = "https://abc.supabase.co";
    expect(isOwnStoragePublicUrl("https://abc.supabase.co/storage/v1/object/public/a/b.png", base)).toBe(true);
    expect(isOwnStoragePublicUrl("https://evil.com/storage/v1/object/public/a.png", base)).toBe(false);
    expect(isOwnStoragePublicUrl("https://abc.supabase.co/storage/v1/object/sign/a.png", base)).toBe(false);
  });
});

describe("디픽 감사 2026-12-05 A5 — 검색 상단 운영 배너 (매장 연결 필수)", () => {
  const preset = adsFormSpotPreset("dipick_search_top");
  it("자리 프리셋이 있고 연결 종류는 매장만", () => {
    expect(preset).toEqual({ formKind: "delivery_banner", inventoryKey: "STORES_SEARCH_TOP" });
    expect(adsFormLinkTypesFor("delivery_banner", preset)).toEqual(["store"]);
    expect(adsFormLinkTypesFor("delivery_banner", adsFormSpotPreset("dipick_home_hero"))).toEqual(["store", "internal_page"]);
    expect(initialAdsFormValues("delivery_banner", preset).link.type).toBe("store");
  });
  it("매장 없는 값 → store_required, 매장 고르면 없음", () => {
    const fields = adsFormFieldsFor("delivery_banner", preset);
    const v = initialAdsFormValues("delivery_banner", preset);
    v.link = { type: "internal_page", value: "/stores" };
    expect(adsFormProblems("delivery_banner", v, "draft", fields, preset)).toContain("store_required");
    v.link = { type: "store", value: "shop", storeId: "s-1", storeName: "Shop" };
    expect(adsFormProblems("delivery_banner", v, "draft", fields, preset)).not.toContain("store_required");
    /** 다른 DIPICK 자리는 그대로 */
    const hero = adsFormSpotPreset("dipick_home_hero");
    const v2 = initialAdsFormValues("delivery_banner", hero);
    expect(adsFormProblems("delivery_banner", v2, "draft", adsFormFieldsFor("delivery_banner", hero), hero)).not.toContain(
      "store_required"
    );
  });
});
