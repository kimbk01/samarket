/**
 * 필리핀 바랑가이 목록 대조 — 주소 단일 정의 1단계 (docs/audit/address-ssot-design-2026-12-06.md §4-1)
 *
 * 서버 전용(1.2MB JSON) — 화면 묶음에서 import 하지 않는다.
 * 원본: data/ph-barangays/barangays-by-city.json (PSGC 2025 2분기, scripts/addresses/build-ph-barangays.mjs)
 *
 * 규칙 (짐작하지 않음)
 * - 시 코드(canonical_lgu_id)가 정해진 뒤 그 시의 목록만 본다.
 * - 후보는 구글 sublocality_level_2 값만(화면이 보냄). 0단계 실측: level_1 은 구역 이름(Ortigas Center·Diliman·Talomo).
 * - 비교는 표기만 맞춘다: Barangay/Brgy 떼기·대소문자·띄어쓰기·문장부호·ñ/n·「Pob.」.
 * - 모든 후보가 가리키는 바랑가이가 정확히 1곳일 때만 확정. 여러 곳·0곳이면 비운다.
 * - Manila 는 구글 level_1 을 공식 구역 14곳과 대조(「Tondo」=「Tondo I/II」 한 건만 명시 표).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const DATA_PATH = join(process.cwd(), "data/ph-barangays/barangays-by-city.json");

export const MANILA_LGU_ID = "1380600000";

type RawEntry = [string, string, string?, string?];
type RawFile = {
  dataset_version: string;
  manila_submunicipalities: Array<[string, string]>;
  cities: Record<string, RawEntry[]>;
};

export type PhBarangay = {
  code: string;
  name: string;
  /** Manila 만 — 공식 구역 코드 */
  submunicipalityCode: string | null;
};

export type PhSubmunicipality = { code: string; name: string };

type CityIndex = {
  list: PhBarangay[];
  byCode: Map<string, PhBarangay>;
  byNorm: Map<string, Set<string>>;
};

let cache: {
  version: string;
  subs: PhSubmunicipality[];
  raw: Record<string, RawEntry[]>;
  cities: Map<string, CityIndex>;
} | null = null;

function load() {
  if (cache) return cache;
  const raw = JSON.parse(readFileSync(DATA_PATH, "utf8")) as RawFile;
  cache = {
    version: raw.dataset_version,
    subs: (raw.manila_submunicipalities ?? []).map(([code, name]) => ({ code, name })),
    raw: raw.cities ?? {},
    cities: new Map(),
  };
  return cache;
}

/** 표기만 맞춘다 — 뜻이 다른 이름을 같게 만들지 않는다 */
export function normalizePhBarangayName(value: string | null | undefined): string {
  let s = String(value ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();
  s = s.replace(/^(barangay|brgy\.?|bgy\.?)\s+/, "");
  s = s.replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  s = s.replace(/\bpob\b/g, "poblacion");
  return s;
}

function cityIndex(lguId: string): CityIndex | null {
  const c = load();
  const hit = c.cities.get(lguId);
  if (hit) return hit;
  const rows = c.raw[lguId];
  if (!rows?.length) return null;
  const list: PhBarangay[] = [];
  const byCode = new Map<string, PhBarangay>();
  const byNorm = new Map<string, Set<string>>();
  const add = (n: string, code: string) => {
    const k = normalizePhBarangayName(n);
    if (!k) return;
    const set = byNorm.get(k) ?? new Set<string>();
    set.add(code);
    byNorm.set(k, set);
  };
  for (const [code, name, sub, old] of rows) {
    const b: PhBarangay = { code, name, submunicipalityCode: sub ? sub : null };
    list.push(b);
    byCode.set(code, b);
    add(name, code);
    if (old) add(old, code);
  }
  const idx = { list, byCode, byNorm };
  c.cities.set(lguId, idx);
  return idx;
}

export function phBarangayDatasetVersion(): string {
  return load().version;
}

/** 그 시의 바랑가이 목록 (선택 화면) — 목록이 없는 시는 빈 배열 */
export function listPhBarangays(lguId: string | null | undefined): PhBarangay[] {
  const id = String(lguId ?? "").trim();
  if (!id) return [];
  return cityIndex(id)?.list ?? [];
}

/** 사용자가 고른 코드가 그 시의 바랑가이인지 */
export function findPhBarangayInCity(lguId: string | null | undefined, code: string | null | undefined): PhBarangay | null {
  const id = String(lguId ?? "").trim();
  const c = String(code ?? "").trim();
  if (!id || !c) return null;
  return cityIndex(id)?.byCode.get(c) ?? null;
}

export type PhBarangayMatch =
  | { kind: "matched"; barangay: PhBarangay }
  | { kind: "ambiguous"; candidates: PhBarangay[] }
  | { kind: "none" };

/** 후보들(구글 level_2 값)을 그 시 목록과 대조 — 가리키는 곳이 정확히 1곳일 때만 matched */
export function matchPhBarangay(lguId: string | null | undefined, candidates: readonly (string | null | undefined)[]): PhBarangayMatch {
  const id = String(lguId ?? "").trim();
  const idx = id ? cityIndex(id) : null;
  if (!idx) return { kind: "none" };
  const codes = new Set<string>();
  for (const cand of candidates) {
    const k = normalizePhBarangayName(cand);
    if (!k) continue;
    for (const code of idx.byNorm.get(k) ?? []) codes.add(code);
  }
  if (codes.size === 1) {
    const b = idx.byCode.get([...codes][0]!);
    return b ? { kind: "matched", barangay: b } : { kind: "none" };
  }
  if (codes.size > 1) {
    return {
      kind: "ambiguous",
      candidates: [...codes].map((c) => idx.byCode.get(c)).filter((b): b is PhBarangay => Boolean(b)),
    };
  }
  return { kind: "none" };
}

/** 공식 이름과 다르게 구글이 주는 Manila 구역 이름 — 표에 적은 것만(짐작 대조 없음) */
const MANILA_SUBMUNICIPALITY_GOOGLE_ALIASES: Readonly<Record<string, string>> = {
  tondo: "1380601000",
};

export function listManilaSubmunicipalities(): PhSubmunicipality[] {
  return load().subs;
}

export function findManilaSubmunicipality(code: string | null | undefined): PhSubmunicipality | null {
  const c = String(code ?? "").trim();
  if (!c) return null;
  return load().subs.find((s) => s.code === c) ?? null;
}

/** 구글 level_1 값들 → Manila 공식 구역 (정확히 1곳일 때만) */
export function matchManilaSubmunicipality(candidates: readonly (string | null | undefined)[]): PhSubmunicipality | null {
  const subs = load().subs;
  const codes = new Set<string>();
  for (const cand of candidates) {
    const k = normalizePhBarangayName(cand);
    if (!k) continue;
    const alias = MANILA_SUBMUNICIPALITY_GOOGLE_ALIASES[k];
    if (alias) codes.add(alias);
    for (const s of subs) if (normalizePhBarangayName(s.name) === k) codes.add(s.code);
  }
  if (codes.size !== 1) return null;
  return findManilaSubmunicipality([...codes][0]);
}
