#!/usr/bin/env node
/**
 * CUT E — Control Plane / Action Center / Bell Cash semantic gate.
 */
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

const root = process.cwd();
const read = (rel) => readFileSync(resolve(root, rel), "utf8");
const fail = (msg) => {
  console.error(`FAIL: ${msg}`);
  process.exit(1);
};
const ok = (msg) => console.log(`OK: ${msg}`);

const anchor = "lib/admin/admin-real-operation-cut-e-control-plane-hard-lock.ts";
const doc = "docs/dibay-admin-real-operation-cut-e-control-plane-hard-lock.md";
if (!existsSync(resolve(root, anchor))) fail(`missing ${anchor}`);
if (!existsSync(resolve(root, doc))) fail(`missing ${doc}`);

const a = read(anchor);
for (const s of [
  "ADMIN_REAL_OPERATION_CUT_E_LOCKED = true",
  "newDbForbidden: true",
  'mutationOwner: "CANONICAL_DOMAIN_ONLY"',
  "storeChargesMustNotDriveCashUi: true",
  'cashCategoryKey: "cash_charges"',
  'tabletControlPlane: "NOT_PROVEN"',
]) {
  if (!a.includes(s)) fail(`anchor missing: ${s}`);
}

const queue = read("lib/admin/admin-action-queue.ts");
if (!queue.includes("cash_charges")) fail("action queue missing cash_charges");
if (!queue.includes('business_cash_charge_requests')) {
  fail("action queue must count business_cash_charge_requests");
}
if (!/\bcharges\s*[:=]\s*cash_charges\s*\+\s*user_charges\b/.test(queue)) {
  fail("actionable charges must be cash+user, not AST-002 store_charges");
}

// 감사 v3 (2026-12-02): 연결 0 이던 DashboardUrgentBlock 삭제 — 캐시 충전 대기는 처리 대기 레지스트리(cash_charges) 한 곳
if (existsSync(resolve(root, "components/admin/dashboard/DashboardUrgentBlock.tsx"))) {
  fail("DashboardUrgentBlock was deleted (감사 v3) and must not return");
}

// 어드민 감사 9단계 L4 (2026-12-04): 아무 화면도 쓰지 않던 부품이라 삭제 — 다시 생기지 않게만 본다
for (const gone of ["components/admin/dashboard/AdminActionCenter.tsx", "components/admin/stores/AdminDeliveryAdsControlPlane.tsx"]) {
  if (existsSync(resolve(root, gone))) fail(`${gone} was deleted (9단계 L4) and must not return`);
}

// F4 (설계 v4 §3): 운영 홈 = 통합 대시보드. 처리 대기(Action Center 앵커 #action-center)는
// 같은 처리 대기 레지스트리를 탭 범위로 거른 오른쪽 목록이 맡는다.
const dash = read("components/admin/dashboard/AdminDashboardPage.tsx");
if (!dash.includes('id="action-center"') || !dash.includes("data-admin-dashboard-pending")) {
  fail("Dashboard must mount the pending-work list (#action-center)");
}
const dashBuild = read("lib/admin/metrics/build-admin-dashboard-overview.ts");
if (!dashBuild.includes("ADMIN_ACTION_QUEUE_REGISTRY")) {
  fail("Dashboard pending list must derive from the action-queue registry");
}

// customer-platform/overview API 는 호출처 0 이라 삭제 (어드민 재감사 v2 §7 · 2026-12-04)
if (existsSync(resolve(root, "app/api/admin/customer-platform/overview/route.ts"))) {
  fail("customer-platform/overview API must stay deleted");
}

const hub = read("components/admin/business/AdminBusinessOpsOverview.tsx");
if (!hub.includes("data-admin-store-ops-hub-links")) fail("Store ops hub links missing");
if (!hub.includes("data-store-hub-financial-statement")) fail("Store finance link missing");

for (const shell of [
  "app/admin/control-plane-v2/page.tsx",
  "app/admin/ads-v2/page.tsx",
  "app/admin/growth-v2/page.tsx",
]) {
  if (existsSync(resolve(root, shell))) fail(`forbidden shell: ${shell}`);
}

ok("CUT E Control Plane hard lock");
process.exit(0);
