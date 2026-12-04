#!/usr/bin/env node
/**
 * CUT F — Full App Placement Map + preview read-model gate.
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

const anchor = "lib/admin/admin-real-operation-cut-f-placement-map-hard-lock.ts";
const doc = "docs/dibay-admin-real-operation-cut-f-placement-map-hard-lock.md";
const model = "lib/admin/placement-map-read-model.ts";
const GONE = [
  "components/admin/stores/AdminPlacementMapPanel.tsx",
  "components/admin/stores/AdminDeliveryAdInventoryManagementView.tsx",
  "components/admin/stores/AdminDeliveryAdDetailWorkspace.tsx",
  "components/admin/dashboard/AdminActionCenter.tsx",
  "lib/admin/placement-map-execution-snapshot.ts",
];

for (const f of [anchor, doc, model]) {
  if (!existsSync(resolve(root, f))) fail(`missing ${f}`);
}
// 어드민 감사 9단계 L4 (2026-12-04): 아무 화면도 쓰지 않던 부품이라 삭제 — 다시 생기지 않게만 본다
for (const f of GONE) {
  if (existsSync(resolve(root, f))) fail(`${f} was deleted (9단계 L4) and must not return`);
}

const a = read(anchor);
for (const s of [
  "ADMIN_REAL_OPERATION_CUT_F_LOCKED = true",
  "adapterOverSeparateRegistries: true",
  "newDbForbidden: true",
  'mutationOwner: "CANONICAL_DOMAIN_ONLY"',
  "hardcodedMarkerCoordinatesForbidden: true",
  "fakeActiveCountForbidden: true",
  "searchTopMayBeRuntimeWithoutSellable: true",
  'tabletPlacementMap: "NOT_PROVEN"',
  'popupRuntimeProduction: "NOT_PROVEN"',
]) {
  if (!a.includes(s)) fail(`anchor missing: ${s}`);
}

const m = read(model);
// 어드민 재감사 v2 §7 (2026-12-04): 옛 위치 주소(이동) 대신 도착 화면(광고 위치 · 배달)
if (!m.includes('PLACEMENT_MAP_ENTRY = "/admin/advertising/placements?domain=delivery"')) {
  fail("map entry must be inventory route");
}
if (!m.includes("listDeliveryPlacementMapRows")) fail("delivery adapter missing");
if (!m.includes("listFeedPlacementMapRows")) fail("feed adapter missing");
if (!m.includes("listPopupPlacementMapRows")) fail("popup adapter missing");
if (!m.includes("assertDeliveryPreviewKeysInRegistry")) {
  fail("preview↔registry assert missing");
}
if (m.includes("CREATE TABLE") || m.includes("from(\"placement_map")) {
  fail("forbidden placement map DB");
}

const home = read("components/admin/stores/AdminStoresHomeShelvesPage.tsx");
if (!home.includes("data-admin-home-placement-map-link")) {
  fail("HOME config → map link missing");
}

const cat = read("components/admin/stores/AdminStoresCategoryPolicyPage.tsx");
if (!cat.includes("data-admin-category-placement-map-link")) {
  fail("CATEGORY config → map link missing");
}

for (const shell of [
  "app/admin/placement-map-v2/page.tsx",
  "app/admin/ads-placement-map/page.tsx",
  "app/admin/unified-placement/page.tsx",
]) {
  if (existsSync(resolve(root, shell))) fail(`forbidden shell: ${shell}`);
}

ok("CUT F Placement Map hard lock");
process.exit(0);
