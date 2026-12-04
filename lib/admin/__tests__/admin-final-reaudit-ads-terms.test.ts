/**
 * 어드민 감사 마무리 재감사 — 광고 용어 뜻 맞춤.
 * 1) 제재 장부 `ad_sanction_end` 줄 = 「정책 위반으로 광고 종료」(ko·en 같은 뜻) · `verify-ads-terms` 계속 통과.
 * 2) 홈 구성 › 상단 배너(보기만)의 visible=false 표시 — 일시중지만이 아니라 초안(intent draft)에서도 생긴다.
 */
import "@/lib/i18n/admin-catalog";
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { translate } from "@/lib/i18n/messages";
import { applyHomeBannerValues } from "@/lib/admin/ads-console/server/update-payloads";
import { planHomeBannerControl } from "@/lib/admin/ads-console/operator-banner-plan";

describe("제재 장부 — 광고 제재 종료 줄 문구", () => {
  it("한국어 = 정책 위반으로 광고가 종료됨(「제재 종료」 아님) · 영어 = Ad ended (policy)", () => {
    const ko = translate("ko", "admin_sanction_ledger_ad_sanction_end");
    expect(ko).not.toMatch(/^제재/);
    expect(ko).toMatch(/정책 위반으로 광고/);
    expect(ko).toMatch(/종료/);
    expect(translate("en", "admin_sanction_ledger_ad_sanction_end")).toBe("Ad ended (policy)");
  });

  it("verify-ads-terms 통과", () => {
    expect(() => execFileSync(process.execPath, ["scripts/verify-ads-terms.mjs"], { stdio: "pipe" })).not.toThrow();
  });
});

describe("홈 구성 › 상단 배너 — 앱에 안 보이는 배너 표시", () => {
  it("visible=false 는 일시중지와 초안 둘 다에서 생긴다", () => {
    const base = {
      id: "b1",
      imageUrl: "",
      ratio: "16:9",
      title: { ko: "", en: "" },
      titleMarked: { ko: "", en: "" },
      body: { ko: "", en: "" },
      href: "",
      visible: true,
      startsAt: "",
      endsAt: "",
    };
    const draft = applyHomeBannerValues(base, {} as never, [], "ko", "draft", "2026-12-04T00:00:00Z");
    expect(draft.visible).toBe(false);
    const cfg = { banners: [{ ...base, deletedAt: null }] } as never;
    const paused = planHomeBannerControl(cfg, "b1", "pause", "2026-12-04T00:00:00Z");
    expect(paused.ok && paused.after.visible).toBe(false);
  });

  it("표시 문구가 일시중지만 말하지 않는다 — 초안도 포함(ko·en)", () => {
    const ko = translate("ko", "ads_v4_f_home_banner_hidden");
    const en = translate("en", "ads_v4_f_home_banner_hidden");
    expect(ko).toContain("일시중지");
    expect(ko).toContain("초안");
    expect(en).toMatch(/paused/i);
    expect(en).toMatch(/draft/i);
  });
});
