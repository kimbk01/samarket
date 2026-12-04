/**
 * Bottom tab Cache-First — no Instant dual-feed enter panel, no (stores) remount group.
 * Hub Surfaces come from route children only (single authority).
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
let failed = false;

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

function fail(msg) {
  failed = true;
  console.error(`verify:bottom-tab-cache-first: ${msg}`);
}

if (fs.existsSync(path.join(ROOT, "app/(stores)"))) {
  fail("app/(stores) route group must be removed — /stores lives under (main) to avoid Provider remount");
}

const storesPage = read("app/(main)/stores/page.tsx");
if (!storesPage.includes("StoresHub") || !storesPage.includes('data-stores-layout-profile="stores-hub"')) {
  fail("app/(main)/stores/page.tsx must render StoresHub with stores-hub marker");
}

const mypage = read("app/(main)/mypage/page.tsx");
if (/^\s*await\s+loadMypageServerShell/m.test(mypage) || /export\s+default\s+async\s+function\s+MypagePage/.test(mypage)) {
  fail("mypage/page.tsx must not blocking-await RSC shell");
}
if (!mypage.includes("<MyContent")) {
  fail("mypage/page.tsx must render MyContent without server await");
}

const transition = read("components/layout/MainShellTabContentTransition.tsx");
if (transition.includes("DeferredMainTabEnterPanel") || /\bsetTimeout\s*\(/.test(transition) || transition.includes("resolveMainTabEnterPanelDeferMs")) {
  fail("MainShellTabContentTransition must not defer tab enter with setTimeout");
}
if (/\bfunction\s+InstantMainTabEnterPanel\b/.test(transition) || /\bTradeMarketTabPushEnterPanel\b/.test(transition)) {
  fail("MainShellTabContentTransition must not create Instant/Trade enter Feed panels");
}
if (!/pendingPushNode=\{null\}/.test(transition)) {
  fail("MainShellTabContentTransition must pass pendingPushNode={null}");
}
if (transition.includes("MainTabSurfaceKeepAlive") || fs.existsSync(path.join(ROOT, "components/layout/MainTabSurfaceKeepAlive.tsx"))) {
  fail("MainTabSurfaceKeepAlive multi-hub host removed — inactive hub URL sync broke bottom-nav");
}

const cross = read("lib/navigation/main-shell-push-session.ts");
if (!/export function isCrossMainShellRouteGroup[\s\S]*return false/.test(cross)) {
  fail("isCrossMainShellRouteGroup must always return false (no remount boundary)");
}


/**
 * 하단 탭 허브 첫 화면 loading = 하단 탭 뼈대와 같은 정지 그림(`BottomNavHubSkeleton`) — 하위 화면만 DIBAY 대기 스피너.
 * 계약 개정 2026-12-04 (설계 `app-resume-hub-flicker-design-2026-12-04` 2-6 · Owner 「승인, 구현」):
 * 예전 「허브 첫 화면 = 아무것도 그리지 않음」은 「뼈대 → 빈 화면 → 화면」 깜박임을 만들었다.
 * 깜빡이는 막대(animate-pulse)·옛 카드 뼈대(MainFeedRouteLoading 등)는 계속 금지.
 */
function mainTabLoadingKeepsHubNull(src) {
  // 내정보 허브는 하단 탭 계약 v2 의 허브 뼈대(`BottomNavHubSkeleton`)가 첫 화면 — 하위 화면만 대기 스피너
  return (
    src.includes("return null") ||
    src.includes("return <MainSegmentPendingLoading") ||
    /return <BottomNavHubSkeleton hub="mypage"(?: targetPath=\{[^}]*\})? \/>/.test(src) ||
    // 모임 첫 화면(`/moim`)도 라운지 메뉴 전환 뼈대와 같은 그림 — 하위 화면은 라우트 그룹 밖이라 예전 동작(감사 L8 · 2026-12-05)
    src.includes('return <BottomNavHubSkeleton hub="moim" targetPath="/moim" />')
  );
}
const segmentPending = read("components/layout/MainSegmentPendingLoading.tsx");
if (
  !/if \(isMainTabKeepAliveHubPath\(pathname\)\) \{[\s\S]{0,200}<BottomNavHubSkeleton\b/.test(segmentPending)
) {
  fail("MainSegmentPendingLoading must render the static BottomNavHubSkeleton on bottom-nav hub roots");
}
if (/animate-pulse/.test(read("components/layout/BottomNavHubSkeleton.tsx"))) {
  fail("BottomNavHubSkeleton must be a static picture (no animate-pulse)");
}
const loadings = [
  "app/(main)/philife/loading.tsx",
  "app/(main)/market/loading.tsx",
  "app/(main)/stores/loading.tsx",
  "app/(main)/community-messenger/loading.tsx",
  "app/(main)/mypage/loading.tsx",
  "app/(main)/moim/(home)/loading.tsx",
];
for (const rel of loadings) {
  const src = read(rel);
  if (!mainTabLoadingKeepsHubNull(src)) {
    fail(`${rel} must return null on hub roots`);
  }
  if (/MainFeedRouteLoading|CommunityFeedSkeleton|animate-pulse/.test(src)) {
    fail(`${rel} must not render skeleton`);
  }
}

if (failed) process.exit(1);
console.log("verify:bottom-tab-cache-first: ok");
