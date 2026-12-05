import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { APP_REVIEW_PLUGIN_CONTRACT_MIN, APP_REVIEW_PLUGIN_ID } from "@/lib/app-review/native-app-review-bridge";
import { USER_SETTINGS_ROW_SELECT } from "@/lib/me/user-settings-select";

/** 구조 확인 — 네이티브 플러그인 등록·메서드·순서가 설계와 같은지 (동작 시험 아님, 동작은 실기 항목) */
const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");
const METHODS = [
  "contractVersion",
  "isStoreInstall",
  "isBusy",
  "recentlyLaunched",
  "beginClaim",
  "getPending",
  "clearPending",
  "wasLaunched",
  "requestReview",
];

describe("앱 리뷰 네이티브 계약 v3 (구조 확인)", () => {
  it("Android: 의존성·등록·메서드·계약 번호·수신 채널은 통화 상수를 직접 참조", () => {
    expect(read("android/app/build.gradle")).toContain('implementation "com.google.android.play:review:');
    expect(read("android/app/src/main/java/com/dibay/app/MainActivity.java")).toContain(
      "registerPlugin(DibayInAppReviewPlugin.class);"
    );
    const plugin = read("android/app/src/main/java/com/dibay/app/DibayInAppReviewPlugin.java");
    expect(plugin).toContain(`@CapacitorPlugin(name = "${APP_REVIEW_PLUGIN_ID}")`);
    for (const m of METHODS) expect(plugin).toContain(`public void ${m}(PluginCall call)`);
    expect(plugin).toContain(`CONTRACT_VERSION = ${APP_REVIEW_PLUGIN_CONTRACT_MIN}`);
    expect(plugin).toContain("IncomingCallNotificationBuilder.CHANNEL_ID.equals(");
    expect(plugin).not.toContain('"dibay_calls_incoming_');
    expect(plugin).toContain("Notification.CATEGORY_CALL");
    expect(plugin).toContain("AudioManager.MODE_NORMAL");
    expect(plugin).not.toContain("READ_PHONE_STATE");
  });

  it("Android: requestReviewFlow 성공 뒤 → 바쁨 확인 → 포기 토큰 확인 → 「띄움」 commit → launchReviewFlow 순서", () => {
    const plugin = read("android/app/src/main/java/com/dibay/app/DibayInAppReviewPlugin.java");
    const body = plugin.slice(plugin.indexOf("public void requestReview(PluginCall call)"));
    const order = [".requestReviewFlow()", "busyReason(getContext())", "abandoned.contains(token)", "KEY_LAUNCHED_TOKEN, token", ".launchReviewFlow("];
    const idx = order.map((s) => body.indexOf(s));
    for (const i of idx) expect(i).toBeGreaterThan(-1);
    expect([...idx].sort((a, b) => a - b)).toEqual(idx);
    expect(plugin).toMatch(/putString\(KEY_PENDING_TOKEN, token\)[^;]*\.commit\(\)/);
  });

  it("iOS: 등록·Xcode 소스·메서드·계약 번호·통화 확인·키체인·설치본 둘 다 판정", () => {
    expect(read("ios/App/App/DibayRootBridgeViewController.swift")).toContain("DibayInAppReviewPlugin(),");
    expect(read("ios/App/App.xcodeproj/project.pbxproj")).toContain("DibayInAppReviewPlugin.swift in Sources");
    const plugin = read("ios/App/App/Plugins/DibayInAppReviewPlugin.swift");
    expect(plugin).toContain(`public let jsName = "${APP_REVIEW_PLUGIN_ID}"`);
    for (const m of METHODS) expect(plugin).toContain(`CAPPluginMethod(name: "${m}"`);
    expect(plugin).toContain(`contractVersionValue = ${APP_REVIEW_PLUGIN_CONTRACT_MIN}`);
    expect(plugin).toContain("CXCallObserver().calls.contains { !$0.hasEnded }");
    expect(plugin).toContain("kSecClassGenericPassword");
    expect(plugin).toContain("sandboxReceipt");
    expect(plugin).toContain("AppTransaction.shared");
    expect(plugin).not.toContain("AppTransaction.refresh");
    const body = plugin.slice(plugin.indexOf("@objc func requestReview"));
    const order = ["hasActiveSystemCall()", "abandoned.contains(token)", "keychainWrite(Self.keyLaunchedToken, token)", "requestReview(in: scene)"];
    const idx = order.map((s) => body.indexOf(s));
    for (const i of idx) expect(i).toBeGreaterThan(-1);
    expect([...idx].sort((a, b) => a - b)).toEqual(idx);
  });

  it("설정 저장(/api/me/settings PATCH 는 읽고 합쳐 service_role 로 저장)이 리뷰 기록 열을 읽지 않음 — 기록이 지워지지 않게", () => {
    expect(USER_SETTINGS_ROW_SELECT).not.toContain("app_review");
  });

  it("좋은 순간: 점수로 거르지 않고, 구매 확정에는 없고, 화면은 가벼운 입구만 import", () => {
    const strip = read("components/trade/TradeRatingStrip.tsx");
    expect(strip).toContain('if (tradeHappened === "yes") noteAppReviewMoment("trade_rating");');
    const store = read("components/mypage/StoreOrderReviewForm.tsx");
    expect(store).toMatch(/\n\s+noteAppReviewMoment\("store_review"\);/);
    expect(store).not.toMatch(/rating\s*>=?\s*\d\)\s*noteAppReviewMoment/);
    for (const p of ["components/trade/TradeFlowBanner.tsx", "components/mypage/purchases/PurchaseHistoryCard.tsx"]) {
      expect(read(p)).not.toContain("noteAppReviewMoment");
    }
    for (const p of [
      "components/philife/PhilifeNeighborhoodWriteForm.tsx",
      "components/trade/TradeRatingStrip.tsx",
      "components/mypage/StoreOrderReviewForm.tsx",
      "components/community-messenger/room/phase2/CommunityMessengerRoomPhase2PeerNotice.tsx",
      "lib/community-messenger/community-messenger-friend-request-client.ts",
      "lib/community-messenger/contacts/contacts-api-client.ts",
      "components/platform/AppReviewActiveDayHost.tsx",
    ]) {
      const src = read(p);
      expect(src).toContain('from "@/lib/app-review/note-app-review-moment"');
      expect(src).not.toContain("app-review-runtime");
    }
    const entry = read("lib/app-review/note-app-review-moment.ts");
    expect(entry).not.toMatch(/^import[^\n]*app-review-runtime/m);
    expect(entry).not.toContain("@/lib/call/");
  });
});
