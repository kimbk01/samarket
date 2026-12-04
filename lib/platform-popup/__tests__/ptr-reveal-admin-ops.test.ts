import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { removePlatformPopupPtrBandVariant } from "@/lib/platform-popup/admin-campaign-writer";
import { computePtrBandLayout, PTR_BAND_SPECS } from "@/lib/platform-popup/ptr-reveal-contract";

// 마무리 R1: PTR 옛 상세 저장 본문(ptr-reveal-admin-patch)은 9단계에서 지운 부품만 써서 삭제 — 「바뀐 것만 저장」 시험 삭제

type Call = { table: string; op: string; filters: Record<string, unknown>; values?: unknown };
function fakeSb(campaign: { status: string; presentation_type: string } | null, readyCount = 1) {
  const calls: Call[] = [];
  const sb = {
    from(table: string) {
      const c: Call = { table, op: "select", filters: {} };
      calls.push(c);
      const q: Record<string, unknown> = {
        select() { return q; },
        update(values: unknown) { c.op = "update"; c.values = values; return q; },
        insert(values: unknown) { c.op = "insert"; c.values = values; return Promise.resolve({ error: null }); },
        eq(k: string, v: unknown) { c.filters[k] = v; return q; },
        maybeSingle() { return Promise.resolve({ data: campaign ? { id: "c1", ...campaign } : null, error: null }); },
        then(res: (v: unknown) => unknown) {
          const data = c.op === "update" && table === "platform_popup_creatives" ? Array.from({ length: readyCount }, (_, i) => ({ id: `r${i}` })) : null;
          return Promise.resolve({ data, error: null }).then(res);
        },
      };
      return q;
    },
  };
  return { sb: sb as never, calls };
}

describe("PTR admin — image variant delete", () => {
  // 광고 설계 v4 §3-7 (2026-12-01): 필수 = 태블릿 띠 + 로고 · 휴대폰 띠 선택
  it("tablet band and logo cannot be deleted while live", async () => {
    for (const variant of ["tablet", "logo"]) {
      const { sb } = fakeSb({ status: "active", presentation_type: "ptr_reveal" });
      expect(await removePlatformPopupPtrBandVariant(sb, { campaignId: "c1", adminUserId: "a", variant })).toMatchObject({ ok: false, error: "ptr_band_required_live" });
    }
  });
  it("phone band delete on a live ad → only that variant rejected, campaign back to review", async () => {
    const { sb, calls } = fakeSb({ status: "active", presentation_type: "ptr_reveal" });
    const r = await removePlatformPopupPtrBandVariant(sb, { campaignId: "c1", adminUserId: "a", variant: "default" });
    expect(r).toMatchObject({ ok: true, revertedToReview: true, removed: 1 });
    const rm = calls.find((c) => c.table === "platform_popup_creatives" && c.op === "update")!;
    expect(rm.filters).toMatchObject({ campaign_id: "c1", status: "ready", variant: "default" });
    expect(calls.some((c) => c.table === "platform_popup_campaigns" && c.op === "update" && (c.values as { status?: string }).status === "pending_review")).toBe(true);
  });
  it("draft: phone band delete allowed, no review flip", async () => {
    const { sb } = fakeSb({ status: "draft", presentation_type: "ptr_reveal" });
    expect(await removePlatformPopupPtrBandVariant(sb, { campaignId: "c1", adminUserId: "a", variant: "default" })).toMatchObject({ ok: true, revertedToReview: false });
  });
  it("popup campaign rejected", async () => {
    const { sb } = fakeSb({ status: "draft", presentation_type: "center_modal" });
    expect(await removePlatformPopupPtrBandVariant(sb, { campaignId: "c1", adminUserId: "a", variant: "tablet" })).toMatchObject({ ok: false, error: "creative_mode_presentation_mismatch" });
  });
});

describe("PTR admin — creation/copy safety (source contract)", () => {
  const writer = readFileSync(join(process.cwd(), "lib/platform-popup/admin-campaign-writer.ts"), "utf8");
  it("new ptr_reveal campaigns start as empty allowlist (nobody)", () => {
    expect(writer).toMatch(/presentationType === "ptr_reveal" \? \{ audience_mode: "allowlist", audience_user_ids: \[\] \}/);
  });
  it("copy carries the audience", () => {
    expect(writer).toContain("...(audienceCopy ?? {})");
  });
});

describe("PTR band source resolution vs measured CSS widths × DPR", () => {
  // 실측 CSS 폭(Cursor 실기기): Samsung SM-M156S 384, Xiaomi 24076RP19G 601. DPR 은 기기 물리 해상도 ÷ CSS 폭.
  it("phone 1280px source ≥ displayed device px up to DPR 3 at ≤ 426 CSS", () => {
    for (const w of [360, 384, 393, 412]) {
      const l = computePtrBandLayout({ variant: "default", frameWidthPx: w, slotHeightPx: 106 });
      expect(l.imageWidthPx * 3).toBeLessThanOrEqual(PTR_BAND_SPECS.default.width);
    }
    // 430(Pro Max)·DPR3 → 1290 device px vs 1280 source: 0.8% 업스케일(허용 범위로 보고)
    const max = computePtrBandLayout({ variant: "default", frameWidthPx: 430, slotHeightPx: 106 });
    expect(max.imageWidthPx * 3 / PTR_BAND_SPECS.default.width).toBeLessThan(1.01);
  });
  it("tablet 2560px source ≥ 848 CSS × DPR 3", () => {
    expect(848 * 3).toBeLessThanOrEqual(PTR_BAND_SPECS.tablet.width);
  });
});

// 마무리 R1: 재감사 E-8(옛 PTR 상세 시간대 변환) 시험도 같은 이유로 삭제
