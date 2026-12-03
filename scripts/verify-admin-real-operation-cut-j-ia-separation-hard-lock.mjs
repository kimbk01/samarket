#!/usr/bin/env node
/**
 * CUT J — Domain / Common Operation IA separation hard lock.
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

const anchor = "lib/admin/admin-real-operation-cut-j-ia-separation-hard-lock.ts";
const doc = "docs/dibay-admin-real-operation-cut-j-ia-separation-hard-lock.md";
const menu = "components/admin/admin-menu.ts";
const routing = "lib/admin/admin-workspace-routing.ts";

for (const f of [anchor, doc, menu, routing]) {
  if (!existsSync(resolve(root, f))) fail(`missing ${f}`);
}

const a = read(anchor);
for (const s of [
  "ADMIN_REAL_OPERATION_CUT_J_LOCKED = true",
  "duplicatePrimaryLeafForbidden: true",
  'placementMapIsConfigWriter: false',
  'homeConfigWorkspace: "delivery"',
  'deliveryAdsOpsWorkspace: "ads"',
  'financeF1F3F4F7: "NOT_PROVEN"',
  'adsApplyActiveApp: "NOT_PROVEN"',
  'resetStorage: "NOT_IMPLEMENTED"',
  // J-AMD-1 Owner-approved SSOT (target order; live menu unchanged until impl auth)
  "CUT_J_J_AMD_1_OWNER_APPROVED = true",
  "CUT_J_WORKSPACE_ORDER_J_AMD_1",
  'fullWorkspaceReorder_J_AMD_2: true',
  'adsPromotionSingleParent_B_X1: true',
  "cutJFullUnlock: true",
  // J-AMD-5 Owner-approved (design v4 O-1..O-3)
  "CUT_J_J_AMD_5_OWNER_APPROVED = true",
  // 감사 v3 (2026-12-02): 내부 도구 24 등 숨긴 화면은 코드 삭제 — 삭제 목록이 고정 규칙에 있어야 한다
  "CUT_J_SYSTEM_V3_DELETED_ROUTES",
  "CUT_J_J_AMD_5_REMOVED_LEAVES",
  "CUT_J_J_AMD_5_ADDED_STAFF_LEAF",
]) {
  if (!a.includes(s)) fail(`anchor missing: ${s}`);
}

const m = read(menu);
if (!m.includes('key: "finance"')) fail("menu missing finance workspace");
if (!m.includes('key: "ads"')) fail("menu missing ads workspace");
if (!m.includes('key: "support"')) fail("menu missing support workspace");
if (!m.includes('key: "notifications"')) fail("menu missing notifications workspace");
// Top-level common/growth dissolved; growth-rec section under promotion is OK (J-AMD-5)
if (!m.includes("// ── FINANCE") || !m.includes("// ── ADS")) {
  fail("menu missing CUT J section markers");
}
if (m.includes("// ── COMMON") || m.includes("// ── GROWTH")) {
  fail("common/growth section markers must stay dissolved");
}
if (/\n  \{\n    key: "growth",/.test(m)) {
  fail("top-level growth workspace must be dissolved");
}
if (/\n  \{\n    key: "common",/.test(m)) {
  fail("top-level common workspace must be dissolved");
}
const r = read(routing);
for (const id of [
  '"dashboard"',
  '"members"',
  '"delivery"',
  '"trade"',
  '"community"',
  '"messenger"',
  '"finance"',
  '"ads"',
  '"support"',
  '"notifications"',
  '"system"',
]) {
  if (!r.includes(id)) fail(`routing missing workspace id ${id}`);
}
if (!m.includes('key: "members"')) fail("menu missing members workspace (J-AMD-1)");

for (const shell of [
  "app/admin/ads-v2/page.tsx",
  "app/admin/growth-v2/page.tsx",
  "app/admin/finance-v2/page.tsx",
  "app/admin/support-v2/page.tsx",
  "app/admin/control-plane-v2/page.tsx",
]) {
  if (existsSync(resolve(root, shell))) fail(`forbidden shell: ${shell}`);
}

// J-AMD-5: duplicate leaves removed from the menu (URLs kept via coveredBy / matchPaths).
for (const key of ["cp-action-queue", "app-categories", "promotion-notifications"]) {
  if (m.includes(`key: "${key}"`)) fail(`J-AMD-5 removed leaf must not return: ${key}`);
}
// J-AMD-5 (F3): 관리자 계정·권한 leaf — members 마지막, master-only (API requireSuperAdmin).
// 어드민 감사 2단계 PM4 (2026-12-03): 감사 기록도 최고관리자 전용(roles master) — 그 앞 줄 형태를 같이 고정.
if (!/key: "audit-logs", title: "", path: "\/admin\/audit-logs", status: "done", roles: \["master"\] \},\n(\s*\/\/.*\n)?\s+\{ key: "admin-staff", title: "", path: "\/admin\/staff", status: "done", roles: \["master"\] \},\n\s+\],/.test(m)) {
  fail("J-AMD-5 admin-staff leaf must be the last master-only members leaf after audit-logs");
}
if (!existsSync(resolve(root, "app/admin/staff/page.tsx"))) fail("J-AMD-5 /admin/staff page missing");
// 감사 v3 (Owner 2026-12-02): 내부 도구 묶음은 메뉴·코드에서 삭제 — 돌아오면 실패
if (m.includes('key: "platform-system"')) {
  fail("감사 v3: internal tools section (platform-system) was deleted and must not return");
}
for (const page of ["app/admin/ops-board/page.tsx", "app/admin/system/page.tsx", "app/admin/feed-emergency/page.tsx", "app/admin/docs/board/page.tsx"]) {
  if (existsSync(resolve(root, page))) fail(`감사 v3: deleted admin page must not return: ${page}`);
}

if (m.includes('path: "/admin/platform-inquiries"')) {
  fail("platform-inquiries must not be primary nav leaf");
}
if (m.includes('key: "store-point-charges-admin"')) {
  fail("AST-002 store-point-charges-admin must not be primary nav");
}

// Delivery must not own delivery-ads as primary sidebar leaf under operations
const deliveryBlock = m.slice(m.indexOf('key: "delivery"'), m.indexOf('key: "trade"'));
if (deliveryBlock.includes('path: "/admin/delivery-ads"')) {
  fail("delivery workspace must not primary-own /admin/delivery-ads leaf");
}

ok("CUT J IA separation hard lock");
process.exit(0);
