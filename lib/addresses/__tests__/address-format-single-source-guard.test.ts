/**
 * 주소 표시 단일 정의 2단계 — 화면은 `lib/addresses/address-format.ts`(`formatAddress`·`addressRecordFrom*`·`formatAddressFullText`)
 * 와 `components/addresses/AddressLines.tsx` 만 쓴다. 예전 주소 표시 함수는 지웠고(남은 호출 0) 다시 생기지 않게 막는다.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const SCAN_DIRS = ["app", "components", "lib", "hooks"];
const SELF = join("lib", "addresses", "__tests__", "address-format-single-source-guard.test.ts");

/** 지운 예전 주소 표시 export 이름 */
const DELETED_EXPORTS = [
  "CanonicalDisplayInput",
  "CANONICAL_DISPLAY_LABELS_FALLBACK",
  "CanonicalDisplayLines",
  "resolveAddressBookTitle",
  "resolveCanonicalChipLine",
  "resolveAddressBookAddressLine",
  "resolveAddressBookDetailLine",
  "resolveCanonicalDisplayLines",
  "formatCanonicalFullLine",
  "displayInputFromDraft",
  "userLabelFromDto",
  "displayInputFromDto",
  "resolveCanonicalChipLineFromDto",
  "formatCanonicalFullLineFromDto",
  "labelTypeFromPreset",
  "formatAddressDeliveryArea",
  "formatAddressFullOneLine",
  "formatAddressBookLine",
  "formatPhDeliveryStreetSummary",
  "formatPhDeliveryAdminLine",
  "dedupePhCommaDuplicateHead",
  "dedupeAdjacentRepeatedStreetPhrase",
  "stripPhAddressCardStreetCore",
  "formatPhAddressCardOneLine",
  "formatPhAddressCardOneLinePlain",
  "formatPhDeliveryListPrimaryLine",
  "CheckoutAddressBodyParts",
  "formatPhDeliveryBlockForCheckout",
  "StoreOrderDeliveryAddressParts",
  "formatStoreOrderDeliveryAddressParts",
  "formatStoreOrderDeliveryAddressPlain",
  "formatStoreOrderDeliveryAddressMultiline",
  "formatCommunityPublicRegionLabel",
  "resolveCommunityPublicRegionLabelForUser",
  "isPhUserAddressRow",
  "formatUserAddressListPlainLine",
  "resolveUserAddressCardPresentation",
  "UserAddressDisplayMode",
  "formatUserAddressShort",
  "formatUserAddressFull",
  "formatUserAddressPublic",
  "formatUserAddressForMode",
  "formatPublicAddress",
  "buildTradeLocationPreviewForPublic",
  "buildExplorationRegionSubtitleLine",
  "buildTradePublicLine",
  "buildAddressListDetailLine",
  "buildDeliveryDetailLines",
  "formatDeliveryAddress",
  "buildAddressManagementListPrimaryLine",
  "resolveStoreRegionCityLabels",
  "formatStoreLocationLine",
  "dedupeAddressSegmentList",
  "StoreAddressDisplayParts",
  "formatPhDetailThenStreetFromParts",
  "formatStoreDetailAddressLine",
  "formatStoreAddressStreetDisplay",
  "formatStoreAddressDetailOnly",
  "formatStoreAddressDetailForDisplay",
  "resolveStoreAddressDisplayParts",
  "formatStorePickupAddressLines",
  "formatTradeMeetSpotLineForList",
  "resolveTradePostListingLocationLine",
  "resolveTradeCardCityAreaLine",
  "lguPublicName",
  "resolveRepresentativeFullAddressLineFromSnapshot",
  "resolveAddressBookPresentationFromSnapshot",
  "useRepresentativeAddressPresentation",
  "useRepresentativeFullAddressLine",
  "RepresentativeAddressPresentationState",
  "formatUserAddressTitle",
  "resolveUserAddressTitle",
  "formatAddressPublicArea",
  "formatAddressFullLines",
  "addressDisplayPartsFromUserAddress",
  "resolvePublicCityName",
  "formatBarangayLabel",
] as const;

/** 지운 예전 주소 표시 파일 */
const DELETED_FILES = [
  "lib/addresses/canonical-address-display.ts",
  "lib/addresses/ph-address-display.ts",
  "lib/addresses/store-order-delivery-address-display.ts",
  "lib/addresses/format-user-address-list-line.ts",
  "lib/addresses/user-address-display-ssot.ts",
];

function listSourceFiles(dir: string, out: string[]): void {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) listSourceFiles(full, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(full);
  }
}

describe("주소 표시 단일 정의 — 예전 표시 함수 재등장 금지", () => {
  it("지운 파일이 없다", () => {
    for (const rel of DELETED_FILES) {
      expect(existsSync(join(ROOT, rel)), `${rel} must stay removed`).toBe(false);
    }
  });

  it("app·components·lib·hooks 어디에도 지운 export 이름이 없다", () => {
    const files: string[] = [];
    for (const d of SCAN_DIRS) {
      const abs = join(ROOT, d);
      if (existsSync(abs)) listSourceFiles(abs, files);
    }
    const pattern = new RegExp(`\\b(${DELETED_EXPORTS.join("|")})\\b`);
    const hits: string[] = [];
    for (const file of files) {
      const rel = relative(ROOT, file);
      if (rel === SELF || rel.split(sep).join("/") === SELF.split(sep).join("/")) continue;
      const lines = readFileSync(file, "utf8").split("\n");
      lines.forEach((line, i) => {
        const m = line.match(pattern);
        if (m) hits.push(`${rel}:${i + 1} ${m[1]}`);
      });
    }
    expect(hits).toEqual([]);
  });
});
