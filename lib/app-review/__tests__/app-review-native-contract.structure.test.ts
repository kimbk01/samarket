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

  it("Android: 진행 중 다른 토큰이면 선점 거절 · 흐름 상태는 프로세스 단위 · 콜백 실패·무응답에도 풀림 · 파괴된 화면에 띄우지 않음", () => {
    const plugin = read("android/app/src/main/java/com/dibay/app/DibayInAppReviewPlugin.java");
    const begin = plugin.slice(plugin.indexOf("public void beginClaim(PluginCall call)"), plugin.indexOf("public void getPending("));
    expect(begin.indexOf('call.reject("pending_exists")')).toBeGreaterThan(-1);
    expect(begin.indexOf('call.reject("pending_exists")')).toBeLessThan(begin.indexOf("putString(KEY_PENDING_TOKEN, token)"));
    expect(plugin).toContain("private static final Object lock");
    expect(plugin).toContain("private static final Set<String> abandoned");
    expect(plugin).toContain("private static boolean flowInFlight");
    expect(plugin).toContain("FLOW_STALE_MS");
    expect(plugin).toContain("!activity.isDestroyed()");
    expect(plugin).toContain("failFlow(call, launchSaved.get())");
    expect(plugin).toContain('call.reject("launch_unknown")');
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
    expect(plugin).toContain('call.reject("pending_exists")');
    expect(plugin).toContain('call.reject("keychain_unavailable")');
    expect(plugin).toContain("private static var abandoned");
    expect(plugin).toContain("withCheckedContinuation");
    expect(plugin).not.toContain("withTaskGroup");
    // 「띄웠는지」·「최근 띄움」은 읽기 오류를 거짓으로 바꾸지 않는다(오류 = 거절)
    for (const fn of ["@objc func wasLaunched", "@objc func recentlyLaunched"]) {
      const b = plugin.slice(plugin.indexOf(fn), plugin.indexOf("@objc func", plugin.indexOf(fn) + 5));
      expect(b).toContain("keychainLookup(");
      expect(b).toContain('call.reject("keychain_unavailable")');
      expect(b).not.toContain("keychainRead(");
    }
    const begin = plugin.slice(plugin.indexOf("@objc func beginClaim"), plugin.indexOf("@objc func getPending"));
    expect(begin.indexOf("keychainWrite(Self.keyPendingUser")).toBeLessThan(begin.indexOf("keychainWrite(Self.keyPendingToken"));
  });

  it("Android: 리뷰 기록 저장소는 자동 백업·기기 이전에서 제외", () => {
    const manifest = read("android/app/src/main/AndroidManifest.xml");
    expect(manifest).toContain('android:fullBackupContent="@xml/backup_rules"');
    expect(manifest).toContain('android:dataExtractionRules="@xml/data_extraction_rules"');
    expect(read("android/app/src/main/res/xml/backup_rules.xml")).toContain('path="dibay_app_review_v3.xml"');
    const de = read("android/app/src/main/res/xml/data_extraction_rules.xml");
    expect(de.match(/path="dibay_app_review_v3.xml"/g)?.length).toBe(2);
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
    expect(read("app/api/me/app-review/release/route.ts")).toContain('rpc("release_app_review_prompt", { p_token: token })');
    const entry = read("lib/app-review/note-app-review-moment.ts");
    expect(entry).not.toMatch(/^import[^\n]*app-review-runtime/m);
    expect(entry).not.toContain("@/lib/call/");
  });
});
