import { describe, expect, it } from "vitest";
import { adsFormFieldsFor, adsFormProblems, emptyAdsFormValues, type AdsFormValues } from "@/lib/admin/ads-console/new-kinds";

/**
 * 결함(2026-12-01 실측): 새 광고 콘솔에서 팝업 버튼 연결을 `/community-messenger` 로 넣으면
 * 캠페인 행만 만들어지고 내용 저장(PATCH)에서 거절돼 그림·기간 없는 초안이 남았다.
 * → 만들기 전 검사(`adsFormProblems`)가 같은 팝업 연결 규칙으로 먼저 막는다.
 */
function popupValues(path: string): AdsFormValues {
  const v = emptyAdsFormValues();
  return { ...v, name: "시험", surfaces: ["TELRING"], link: { ...v.link, type: "internal_page", value: path } };
}

describe("팝업 버튼 연결 — 만들기 전 검사", () => {
  const fields = adsFormFieldsFor("popup");

  it("메신저 경로는 link_invalid 로 막는다 (캠페인 행을 만들기 전)", () => {
    expect(adsFormProblems("popup", popupValues("/community-messenger"), "draft", fields)).toContain("link_invalid");
  });

  it("어드민 경로도 막는다", () => {
    expect(adsFormProblems("popup", popupValues("/admin"), "draft", fields)).toContain("link_invalid");
  });

  it("마켓·모임 경로는 통과", () => {
    expect(adsFormProblems("popup", popupValues("/market"), "draft", fields)).not.toContain("link_invalid");
    expect(adsFormProblems("popup", popupValues("/moim"), "draft", fields)).not.toContain("link_invalid");
  });

  it("팝업이 아닌 광고(피드 배너)는 이 검사를 하지 않는다", () => {
    const v = popupValues("/community-messenger");
    expect(adsFormProblems("feed_trade", v, "draft", ["link"])).not.toContain("link_invalid");
  });

  it("버튼 글 25자는 text_too_long 으로 막는다 (서버 한도 24자)", () => {
    const v = { ...popupValues("/market"), ctaLabel: "x".repeat(25) };
    expect(adsFormProblems("popup", v, "draft", fields)).toContain("text_too_long");
    expect(adsFormProblems("popup", { ...v, ctaLabel: "x".repeat(24) }, "draft", fields)).not.toContain("text_too_long");
  });

  it("당김 배너 지정 회원에 uuid 가 아닌 값이면 audience_invalid", () => {
    const v = { ...popupValues("/market"), audienceMode: "allowlist" as const, audienceUserIds: "q테스트1" };
    expect(adsFormProblems("ptr", v, "draft", adsFormFieldsFor("ptr"))).toContain("audience_invalid");
    const ok = { ...v, audienceUserIds: "9259ab7d-ae5f-4d4a-819a-8d5bd568ecf8" };
    expect(adsFormProblems("ptr", ok, "draft", adsFormFieldsFor("ptr"))).not.toContain("audience_invalid");
  });
});
