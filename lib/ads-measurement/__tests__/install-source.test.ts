import { describe, expect, it } from "vitest";
import {
  shouldReportInstallReferrer,
  classifyInstallSource,
  epochSecondsToIso,
  parseInstallReferrer,
} from "@/lib/ads-measurement/install-source";

/** 설계 docs/audit/install-attribution-design-2026-11-30.md §2 출처 분류 — 실제 리퍼러 모양으로 확인 */
const android = (raw: string, available = true) =>
  classifyInstallSource({ platform: "android", available, parsed: parseInstallReferrer(raw) });

describe("parseInstallReferrer", () => {
  it("utm 4개와 gclid 여부만 꺼낸다 (gclid 값은 남기지 않음)", () => {
    const p = parseInstallReferrer("utm_source=google&utm_medium=cpc&utm_campaign=dibay&utm_content=a&gclid=Cj0KCQ");
    expect(p).toEqual({ utmSource: "google", utmMedium: "cpc", utmCampaign: "dibay", utmContent: "a", hasGclid: true });
    expect(JSON.stringify(p)).not.toContain("Cj0KCQ");
  });
  it("한 번 더 인코딩된 리퍼러도 읽는다", () => {
    expect(parseInstallReferrer("utm_source%3Dmeta%26utm_campaign%3Dfb_fil").utmCampaign).toBe("fb_fil");
  });
  it("빈 값·문자열 아님·깨진 값은 모두 null", () => {
    expect(parseInstallReferrer("")).toMatchObject({ utmSource: null, hasGclid: false });
    expect(parseInstallReferrer(42)).toMatchObject({ utmSource: null });
    expect(parseInstallReferrer("%E0%A4%A&=x&utm_source=%")).toMatchObject({ utmSource: "%" });
  });
  it("각 값은 120자로 자른다", () => {
    expect(parseInstallReferrer(`utm_campaign=${"a".repeat(300)}`).utmCampaign).toHaveLength(120);
  });
});

describe("classifyInstallSource", () => {
  it("Play 자연 설치", () => expect(android("utm_source=google-play&utm_medium=organic")).toBe("organic"));
  it("리퍼러 비어 있음 = 자연", () => expect(android("")).toBe("organic"));
  it("Google Ads (gclid)", () => expect(android("gclid=abc")).toBe("google_ads"));
  it("Google cpc", () => expect(android("utm_source=google&utm_medium=cpc")).toBe("google_ads"));
  it("Meta 앱 설치 광고(apps.facebook.com)", () =>
    expect(android("utm_source=apps.facebook.com&utm_campaign=fb4a&utm_content=%7B%22app%22%3A0%7D")).toBe("meta"));
  it("Instagram", () => expect(android("utm_source=instagram.com")).toBe("meta"));
  it("우리 링크 표시 utm_source=meta", () => expect(android("utm_source=meta&utm_campaign=fb_fil")).toBe("meta"));
  it("TikTok", () => expect(android("utm_source=tiktok")).toBe("tiktok"));
  it("Play 「(not set)」 은 자연", () => {
    expect(android("utm_source=(not%20set)&utm_medium=(not%20set)")).toBe("organic");
    expect(android("utm_source=google-play&utm_medium=(not%20set)")).toBe("organic");
  });
  it("소문자 %3d 로 한 번 더 인코딩된 것도 읽는다", () => expect(android("utm_source%3dtiktok")).toBe("tiktok"));
  it("그 밖", () => expect(android("utm_source=test&utm_campaign=qa")).toBe("other"));
  it("리퍼러를 못 읽음", () => expect(android("utm_source=meta", false)).toBe("unavailable"));
  it("iOS 는 항상 ios_unknown", () =>
    expect(classifyInstallSource({ platform: "ios", available: true, parsed: parseInstallReferrer("gclid=x") })).toBe("ios_unknown"));
});

describe("epochSecondsToIso", () => {
  it("정상 초 → ISO", () => expect(epochSecondsToIso(1764400000)).toBe(new Date(1764400000 * 1000).toISOString()));
  it("0·음수·밀리초·문자 아님 → null", () => {
    expect(epochSecondsToIso(0)).toBeNull();
    expect(epochSecondsToIso(-5)).toBeNull();
    expect(epochSecondsToIso(1764400000000)).toBeNull();
    expect(epochSecondsToIso("x")).toBeNull();
  });
});

describe("shouldReportInstallReferrer", () => {
  it("읽음·iOS·영구 실패만 보낸다", () => {
    expect(shouldReportInstallReferrer({ available: true })).toBe(true);
    expect(shouldReportInstallReferrer({ available: false, reason: "ios" })).toBe(true);
    expect(shouldReportInstallReferrer({ available: false, reason: "response_2" })).toBe(true);
  });
  it("일시 실패는 보내지 않는다(다음에 다시)", () => {
    for (const reason of ["timeout", "disconnected", "response_1", "response_-1", "connect_failed", "read_failed", "build_failed"]) {
      expect(shouldReportInstallReferrer({ available: false, reason })).toBe(false);
    }
    expect(shouldReportInstallReferrer(null)).toBe(false);
  });
});
