/**
 * 광고 감사 2026-12-01 — 당겨서 새로고침(PTR)·인트로 어드민 결함 실패 재현 시험.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";

vi.mock("server-only", () => ({}));

const { deleteMock, patchMock, stub } = vi.hoisted(() => {
  const stub = () => vi.fn(async () => Response.json({ ok: true }));
  return {
    stub,
    deleteMock: vi.fn(async (_req: Request, _ctx: { params: Promise<{ campaignId: string }> }) => Response.json({ ok: true })),
    patchMock: vi.fn(async () => Response.json({ ok: true })),
  };
});
vi.mock("@/app/api/admin/feed-ads/route", () => ({ POST: stub() }));
vi.mock("@/app/api/admin/feed-ads/[campaignId]/route", () => ({ PATCH: stub() }));
vi.mock("@/app/api/admin/feed-ad-requests/[id]/route", () => ({ PATCH: stub() }));
vi.mock("@/app/api/admin/ads-console/action/route", () => ({ POST: stub() }));
vi.mock("@/app/api/admin/delivery-ads/first-party/route", () => ({ POST: stub() }));
vi.mock("@/app/api/admin/delivery-ads/[campaignId]/route", () => ({ PATCH: stub() }));
vi.mock("@/app/api/admin/platform-popup-campaigns/route", () => ({ GET: stub(), POST: stub() }));
vi.mock("@/app/api/admin/platform-popup-campaigns/[campaignId]/route", () => ({ PATCH: patchMock }));
vi.mock("@/app/api/admin/platform-popup-campaigns/[campaignId]/creative/route", () => ({
  POST: stub(),
  DELETE: deleteMock,
}));
vi.mock("@/app/api/admin/platform-popup-campaigns/[campaignId]/transition/route", () => ({ POST: stub() }));
vi.mock("@/app/api/admin/launch-intro/pool/route", () => ({ GET: stub(), POST: stub() }));
vi.mock("@/app/api/admin/launch-intro/pool/[creativeId]/route", () => ({ PATCH: stub() }));
vi.mock("@/app/api/admin/home-layout/route", () => ({ PUT: stub() }));
vi.mock("@/app/api/admin/banners/route", () => ({ GET: stub(), POST: stub() }));
vi.mock("@/app/api/admin/banners/[id]/route", () => ({ PATCH: stub() }));
vi.mock("@/app/api/admin/platform-events/[eventId]/distribution/route", () => ({ PUT: stub() }));
vi.mock("@/lib/home/load-home-layout-server", () => ({ loadHomeLayoutFromStore: vi.fn() }));

import { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adsFormChangedFields, adsFormFieldsFor, initialAdsFormValues, sanitizeAdsFormValues, type AdsFormValues } from "@/lib/admin/ads-console/new-kinds";
import { introBody, popupPatchBody } from "@/lib/admin/ads-console/server/update-payloads";
import { introValuesOf, popupValuesOf } from "@/lib/admin/ads-console/server/update-source-map";
import { createAdsFormWriters } from "@/lib/admin/ads-console/server/update-writers";

const NOW = "2026-12-02T00:00:00.000Z";

describe("광고 감사 2026-12-01 — PTR 어드민", () => {
  it("새 PTR 기본 대상 = 지정 회원(계약 §PTR 시험 노출) — 예전: 전체", () => {
    expect(initialAdsFormValues("ptr").audienceMode).toBe("allowlist");
    expect(initialAdsFormValues("ptr").frequencyMode).toBe("once_per_session"); // 서버 기본과 같음
  });
  it("PTR 폼에 빈도 칸이 있고 저장 값에 frequencyMode 가 실린다 — 예전: 팝업만", () => {
    expect(adsFormFieldsFor("ptr")).toContain("frequency");
    const v: AdsFormValues = { ...initialAdsFormValues("ptr"), frequencyMode: "once_per_day" };
    expect(popupPatchBody("ptr", v, ["frequency"], null)).toEqual({ frequencyMode: "once_per_day" });
    expect(popupPatchBody("ptr", v, "all", null).frequencyMode).toBe("once_per_day");
  });
  it("PTR 수정 화면은 저장된 빈도를 읽는다", () => {
    expect(popupValuesOf({ presentationType: "ptr_reveal", frequencyMode: "once_per_day" }).values.frequencyMode).toBe("once_per_day");
  });
});

describe("광고 감사 2026-12-01 — 인트로 어드민", () => {
  it("인트로 폼에 언어·광고 표기 칸", () => {
    expect(adsFormFieldsFor("intro")).toEqual(expect.arrayContaining(["locale", "adLabel"]));
  });
  it("서버로 보낸 언어·광고 표기가 정리 단계에서 남고 변경으로 잡힌다", () => {
    const base = initialAdsFormValues("intro");
    const sent = sanitizeAdsFormValues({ ...base, introKind: "event", locale: "en", showAdLabel: false });
    expect(sent.locale).toBe("en");
    expect(sent.showAdLabel).toBe(false);
    expect(sanitizeAdsFormValues({ ...base, introKind: "ad", showAdLabel: false }).showAdLabel).toBe(true);
    expect(adsFormChangedFields({ ...base, introKind: "event" }, sent, adsFormFieldsFor("intro"))).toEqual(
      expect.arrayContaining(["locale", "adLabel"])
    );
  });
  it("언어 저장·읽기 — 예전: 늘 「모든 언어」", () => {
    const v: AdsFormValues = { ...initialAdsFormValues("intro"), locale: "ko" };
    expect(introBody(v, null, ["locale"], NOW, null)).toEqual({ locale: "ko" });
    expect(introValuesOf({ locale: "en" }).locale).toBe("en");
    expect(introValuesOf({}).locale).toBe("all");
  });
  it("이벤트 소재도 광고 표기를 켤 수 있다 · 종류 광고는 켬 고정", () => {
    const ev: AdsFormValues = { ...initialAdsFormValues("intro"), introKind: "event", showAdLabel: true };
    expect(introBody(ev, null, ["adLabel"], NOW, null)).toEqual({ showAdLabel: true });
    expect(introBody({ ...ev, showAdLabel: false }, null, ["adLabel"], NOW, null)).toEqual({ showAdLabel: false });
    expect(introBody({ ...ev, introKind: "ad", showAdLabel: false }, null, ["adLabel"], NOW, null)).toEqual({ showAdLabel: true });
    expect(introValuesOf({ kind: "event", show_ad_label: true }).showAdLabel).toBe(true);
    expect(introValuesOf({ kind: "notice", show_ad_label: false }).showAdLabel).toBe(false);
  });
});

describe("광고 감사 2026-12-01 — PTR 휴대폰 띠 삭제", () => {
  beforeEach(() => {
    deleteMock.mockClear();
    patchMock.mockClear();
  });
  const req = new NextRequest("http://localhost/api/admin/ads-console/form", { method: "POST" });
  const writers = createAdsFormWriters({ req, sb: {} as SupabaseClient });
  const before: AdsFormValues = {
    ...initialAdsFormValues("ptr"),
    name: "PTR A",
    image: { mainUrl: "https://x/tablet.png", wideUrl: "https://x/phone.png" },
  };
  const source = {
    consoleKind: "ptr" as const,
    id: "c1",
    formKind: "ptr" as const,
    advertiserClass: "platform" as never,
    preset: null,
    values: before,
    revision: "r",
    native: {},
  };

  it("휴대폰 띠를 지우고 저장 → 서버 삭제(variant=default · 사유) — 예전: 화면 값만 비움", async () => {
    const after: AdsFormValues = { ...before, image: { mainUrl: "https://x/tablet.png", wideUrl: null } };
    const changed = adsFormChangedFields(before, after, adsFormFieldsFor("ptr"));
    expect(changed).toContain("image");
    const r = await writers.ptr!.edit!({
      mode: "edit",
      source,
      expectedRevision: "r",
      values: after,
      changed,
      reason: "휴대폰 띠 내림",
      lang: "ko",
      nowIso: NOW,
    });
    expect(r.ok).toBe(true);
    expect(deleteMock).toHaveBeenCalledTimes(1);
    const [dreq, dctx] = deleteMock.mock.calls[0]!;
    expect(new URL(dreq.url).searchParams.get("variant")).toBe("default");
    expect(dreq.method).toBe("DELETE");
    expect(await dreq.json()).toEqual({ reason: "휴대폰 띠 내림" });
    expect(await dctx.params).toEqual({ campaignId: "c1" });
  });

  it("휴대폰 띠를 그대로 두면 삭제하지 않는다", async () => {
    await writers.ptr!.edit!({
      mode: "edit",
      source,
      expectedRevision: "r",
      values: { ...before, name: "PTR B" },
      changed: ["name"],
      reason: "이름",
      lang: "ko",
      nowIso: NOW,
    });
    expect(deleteMock).not.toHaveBeenCalled();
  });
});
