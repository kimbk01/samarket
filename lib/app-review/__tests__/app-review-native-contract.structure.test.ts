import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { APP_REVIEW_PLUGIN_ID } from "@/lib/app-review/native-app-review-bridge";

/** 구조 확인 — 네이티브 플러그인 등록·메서드 이름이 웹 브리지와 같은지 (동작 시험 아님) */
const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");

describe("앱 리뷰 네이티브 계약 (구조 확인)", () => {
  it("Android: Play Review 의존성·플러그인 등록·메서드", () => {
    expect(read("android/app/build.gradle")).toContain('implementation "com.google.android.play:review:');
    expect(read("android/app/src/main/java/com/dibay/app/MainActivity.java")).toContain(
      "registerPlugin(DibayInAppReviewPlugin.class);"
    );
    const plugin = read("android/app/src/main/java/com/dibay/app/DibayInAppReviewPlugin.java");
    expect(plugin).toContain(`@CapacitorPlugin(name = "${APP_REVIEW_PLUGIN_ID}")`);
    expect(plugin).toContain("public void isStoreInstall(PluginCall call)");
    expect(plugin).toContain("public void requestReview(PluginCall call)");
    expect(plugin).toContain('"com.android.vending"');
  });

  it("iOS: 앱 대상 등록·Xcode 소스 포함·메서드", () => {
    expect(read("ios/App/App/DibayRootBridgeViewController.swift")).toContain("DibayInAppReviewPlugin(),");
    const pbx = read("ios/App/App.xcodeproj/project.pbxproj");
    expect(pbx).toContain("DibayInAppReviewPlugin.swift in Sources");
    const plugin = read("ios/App/App/Plugins/DibayInAppReviewPlugin.swift");
    expect(plugin).toContain(`public let jsName = "${APP_REVIEW_PLUGIN_ID}"`);
    expect(plugin).toContain('CAPPluginMethod(name: "isStoreInstall"');
    expect(plugin).toContain('CAPPluginMethod(name: "requestReview"');
    expect(plugin).toContain("sandboxReceipt");
  });
});
