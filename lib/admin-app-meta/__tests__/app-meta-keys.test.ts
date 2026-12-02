/** v2.1 B2 — 앱 메타 관리 키·값 형식 */
import { describe, expect, it } from "vitest";
import { isAppMetaKey, isAppMetaToggleKey, normalizeAppMetaValue } from "@/lib/admin-app-meta/app-meta-keys";

describe("app meta keys", () => {
  it("관리 키 2종만 허용 (감사 v3 6-6: 표시 버전·빌드 번호 삭제)", () => {
    expect(isAppMetaKey("android_min_version_code")).toBe(true);
    expect(isAppMetaKey("android_immediate_update")).toBe(true);
    expect(isAppMetaKey("app_version")).toBe(false);
    expect(isAppMetaKey("app_build")).toBe(false);
    expect(isAppMetaKey("anything_else")).toBe(false);
  });

  it.each([
    ["android_min_version_code", "120", "120"],
    ["android_min_version_code", "-1", null],
    ["android_immediate_update", "TRUE", "true"],
    ["android_immediate_update", "yes", null],
    ["android_min_version_code", "  ", ""],
  ] as const)("%s=%j → %j", (key, raw, expected) => {
    expect(normalizeAppMetaValue(key, raw)).toBe(expected);
  });
});

describe("toggle keys (켜기/끄기 스위치 저장)", () => {
  it("only android_immediate_update is a switch; saved values are \"true\" or empty", () => {
    expect(isAppMetaToggleKey("android_immediate_update")).toBe(true);
    expect(isAppMetaToggleKey("android_min_version_code")).toBe(false);
    expect(normalizeAppMetaValue("android_immediate_update", "true")).toBe("true");
    expect(normalizeAppMetaValue("android_immediate_update", "")).toBe("");
  });
});
