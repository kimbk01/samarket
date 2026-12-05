#!/usr/bin/env node
/**
 * 필리핀 바랑가이 목록(서버 전용) 만들기 — 주소 단일 정의 1단계 (docs/audit/address-ssot-design-2026-12-06.md §4-1)
 *
 * 원본: PSA PSGC 2025 2분기 — `@jobuntux/psgc@0.2.1` data/2025-2Q/barangays.json
 *       (시 목록 data/trade-national-lgu 와 같은 묶음·같은 판. muncities.json sha256 동일)
 * 사용: node scripts/addresses/build-ph-barangays.mjs <barangays.json 경로>
 * 결과: data/ph-barangays/barangays-by-city.json (시 코드별 [바랑가이 코드, 공식 이름, (Manila 구역 코드)])
 *
 * 같은 원본 → 같은 결과(정렬 고정). 원본 파일은 저장소에 넣지 않는다(6MB) — sha256 만 기록.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "../..");
const OUT_DIR = join(ROOT, "data/ph-barangays");
const EXPECTED_SHA256 = "fd7541fbf0eb727ba6d512ada1a7c4415467b62e020faf369b7bc0e5d734668f";

const src = process.argv[2];
if (!src) {
  console.error("usage: node scripts/addresses/build-ph-barangays.mjs <barangays.json>");
  process.exit(1);
}
const buf = readFileSync(src);
const sha256 = createHash("sha256").update(buf).digest("hex");
if (process.env.PH_BARANGAYS_EXPECT_SHA !== "skip" && sha256 !== EXPECTED_SHA256) {
  console.error(`barangays.json sha256 mismatch: ${sha256}`);
  process.exit(1);
}
const rows = JSON.parse(buf.toString("utf8"));

/** Manila(1380600000) 바랑가이는 PSGC 에서 하위 구역(13806xx000) 아래에 있다 → 시 코드로 묶고 구역 코드를 따로 둔다 */
const MANILA = "1380600000";
const cities = {};
for (const b of rows) {
  const code = String(b.psgcCode).trim();
  const name = String(b.brgyName ?? "").replace(/\s+/g, " ").trim();
  if (!/^\d{10}$/.test(code) || !name) continue;
  const cityRaw = `${b.regCode}${b.munCityCode}000`;
  const isManila = cityRaw.startsWith("13806");
  const city = isManila ? MANILA : cityRaw;
  const old = String(b.brgyOldName ?? "").replace(/\s+/g, " ").trim();
  /** [코드, 공식 이름, Manila 구역 코드 또는 "", 예전 이름 또는 ""] — 끝의 빈 값은 뺀다 */
  const entry = [code, name, isManila ? cityRaw : "", old && old !== name ? old : ""];
  while (entry.length > 2 && entry[entry.length - 1] === "") entry.pop();
  (cities[city] ??= []).push(entry);
}
for (const k of Object.keys(cities)) cities[k].sort((a, b) => a[0].localeCompare(b[0]));
const sortedCities = Object.fromEntries(Object.keys(cities).sort().map((k) => [k, cities[k]]));

/** Manila 공식 구역 14곳 — PSGC 이름 그대로 (muncities.json 13806xx000) */
const MANILA_SUBMUNICIPALITIES = [
  ["1380601000", "Tondo I/II"],
  ["1380602000", "Binondo"],
  ["1380603000", "Quiapo"],
  ["1380604000", "San Nicolas"],
  ["1380605000", "Santa Cruz"],
  ["1380606000", "Sampaloc"],
  ["1380607000", "San Miguel"],
  ["1380608000", "Ermita"],
  ["1380609000", "Intramuros"],
  ["1380610000", "Malate"],
  ["1380611000", "Paco"],
  ["1380612000", "Pandacan"],
  ["1380613000", "Port Area"],
  ["1380614000", "Santa Ana"],
];

mkdirSync(OUT_DIR, { recursive: true });
const out = {
  dataset_version: "PSGC-2025-2Q",
  source: "@jobuntux/psgc@0.2.1 data/2025-2Q/barangays.json (PSA PSGC, MIT packaging)",
  source_sha256: sha256,
  entry_format: "[barangay_code, official_name, manila_submunicipality_code_or_empty?, old_name?]",
  barangay_count: rows.length,
  city_count: Object.keys(sortedCities).length,
  manila_submunicipalities: MANILA_SUBMUNICIPALITIES,
  cities: sortedCities,
};
writeFileSync(join(OUT_DIR, "barangays-by-city.json"), `${JSON.stringify(out)}\n`);
console.log(`barangays=${rows.length} cities=${out.city_count} sha256=${sha256}`);
