/**
 * 재감사 v2 §4-5 — 「관리자 전원」 화면 안의 좁은 권한 쓰기 버튼은 권한 판정 + 이유 표시를 한다 (래칫 · 감소만).
 *
 * 화면 접근표에서 쓰기(action) 요구가 「관리자 전원」인 화면(page.tsx + import 한 관리자 파일)을 모은다.
 * 그 파일이 변경 요청(POST·PUT·PATCH·DELETE)을 보내는 `/api/admin/**` route 가 좁은 권한 가드
 * (`requireAdminPermission*`·`requireCommunityAdmin`·`requireSuperAdmin`·채팅·광고 쓰기 가드 등)를 쓰는데,
 * 그 파일에 막힘 버튼 판정(`AdminGuardedButton`·`useAdminWriteGuard`·`saveGuardPath`)이 없으면 위반 1(요청마다).
 * 권한 없는 쓰기 버튼은 숨기지 않고 꺼서 이유를 보인다(S6) — 서버만 403 을 내면 운영자는 눌러 본 뒤에야 안다.
 *
 * 2026-12-04 재현: `/admin/delivery-screens`(관리자 전원)의 분류 편집 6곳(`AdminStoreTaxonomyManager` → business)·
 * 홈 배너 스위치(`AdminDeliveryAdPlacementPolicyPanel` → business).
 * 기준선: `admin-any-screen-write-guard-baseline.json` — 늘면 실패, 줄면 기준선을 낮추라고 실패.
 * 갱신: `WRITE_ADMIN_ANY_WRITE_BASELINE=1 npx vitest run lib/admin/__tests__/admin-any-screen-write-guard-ratchet.test.ts`
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { resolveAdminRouteAccess } from "@/lib/admin/access/admin-route-access";

const ROOT = process.cwd();
const BASELINE_FILE = path.join(ROOT, "lib/admin/__tests__/admin-any-screen-write-guard-baseline.json");
const NARROW_API_GUARD =
  /\brequire(?:AdminPermission|AdminPermissionInScope|AdminPermissionForApiUser|AnyAdminPermission|CommunityAdmin|CommunitySuperAdmin|SuperAdmin|ChatAdmin|ChatRoomAdmin|ChatRoomAdminForRow|AdsWriteAdmin|AdminSampleCatalogStore|AdminMoneyAction)\(/;
const CLIENT_WRITE_GUARD = /\b(?:AdminGuardedButton|useAdminWriteGuard|saveGuardPath|useAdsConsoleWriteGuard)\b/;

const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
const read = (f: string) => fs.readFileSync(path.join(ROOT, f), "utf8");

function listPages(dir = "app/admin"): string[] {
  const out: string[] = [];
  for (const name of fs.readdirSync(path.join(ROOT, dir))) {
    const rel = `${dir}/${name}`;
    if (fs.statSync(path.join(ROOT, rel)).isDirectory()) out.push(...listPages(rel));
    else if (name === "page.tsx") out.push(rel);
  }
  return out;
}

function resolveImport(spec: string, from: string): string | null {
  let p: string;
  if (spec.startsWith("@/")) p = spec.slice(2);
  else if (spec.startsWith(".")) p = path.join(path.dirname(from), spec);
  else return null;
  if (!/^(?:app\/admin|components\/(?:admin|finance)|lib\/admin)/.test(p)) return null;
  for (const ext of ["", ".tsx", ".ts", "/index.tsx", "/index.ts"]) {
    const f = p + ext;
    const abs = path.join(ROOT, f);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile() && /\.(tsx|ts)$/.test(f) && !f.includes("__tests__")) return f;
  }
  return null;
}

function closure(entry: string): string[] {
  const seen = new Set<string>();
  const stack = [entry];
  while (stack.length) {
    const f = stack.pop()!;
    if (seen.has(f)) continue;
    seen.add(f);
    for (const m of read(f).matchAll(/(?:from|import)\s*\(?\s*"([^"]+)"/g)) {
      const r = resolveImport(m[1], f);
      if (r) stack.push(r);
    }
  }
  return [...seen];
}

/** `/api/admin/a/${x}/b` → `app/api/admin/a/[id]/b/route.ts` (없으면 null). */
function apiRouteFile(url: string): string | null {
  const segs = url.replace(/^\/api\/admin\/?/, "").split("?")[0].split("/").filter(Boolean);
  let dir = "app/api/admin";
  for (const seg of segs) {
    const literal = !seg.includes("${");
    if (literal && fs.existsSync(path.join(ROOT, dir, seg))) {
      dir = `${dir}/${seg}`;
      continue;
    }
    const dyn = fs.readdirSync(path.join(ROOT, dir)).find((n) => n.startsWith("[") && fs.statSync(path.join(ROOT, dir, n)).isDirectory());
    if (!dyn) return null;
    dir = `${dir}/${dyn}`;
  }
  const f = `${dir}/route.ts`;
  return fs.existsSync(path.join(ROOT, f)) ? f : null;
}

/** 파일 안 변경 요청 → 대상 admin API 주소. */
function mutationUrls(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/fetch\(\s*([`"'])(\/api\/admin\/[^`"']+)\1\s*,\s*\{([\s\S]{0,300}?)\}/g)) {
    if (/method:\s*["'](?:POST|PUT|PATCH|DELETE)["']/.test(m[3])) out.push(m[2]);
  }
  return out;
}

function computeCounts(): Record<string, number> {
  const counts: Record<string, number> = {};
  const screens = listPages().filter((page) => {
    const route = page.replace(/^app/, "").replace(/\/page\.tsx$/, "").replace(/\[[^\]]+\]/g, "x");
    return resolveAdminRouteAccess(route).actionRequirement.kind === "any_admin";
  });
  const files = new Set(screens.flatMap((p) => closure(p)));
  for (const f of [...files].sort()) {
    const src = strip(read(f));
    if (CLIENT_WRITE_GUARD.test(src)) continue;
    const narrow = mutationUrls(src).filter((url) => {
      const api = apiRouteFile(url);
      return api !== null && NARROW_API_GUARD.test(read(api));
    });
    if (narrow.length) counts[f] = narrow.length;
  }
  return counts;
}

describe("§4-5 관리자 전원 화면 안 좁은 권한 쓰기 = 막힘 버튼 판정 (기준선 감소만)", () => {
  const current = computeCounts();
  if (process.env.WRITE_ADMIN_ANY_WRITE_BASELINE === "1") {
    fs.writeFileSync(BASELINE_FILE, `${JSON.stringify(current, null, 2)}\n`);
  }
  const baseline = fs.existsSync(BASELINE_FILE)
    ? (JSON.parse(fs.readFileSync(BASELINE_FILE, "utf8")) as Record<string, number>)
    : {};

  it("분류 편집·홈 배너 스위치는 판정이 있다 (재현 2곳)", () => {
    expect(current["components/admin/stores/AdminStoreTaxonomyManager.tsx"] ?? 0).toBe(0);
    expect(current["components/admin/stores/AdminDeliveryAdPlacementPolicyPanel.tsx"] ?? 0).toBe(0);
  });

  it("위반이 기준선보다 늘지 않는다", () => {
    const increased = Object.entries(current)
      .filter(([k, n]) => n > (baseline[k] ?? 0))
      .map(([k, n]) => `${k}: ${baseline[k] ?? 0} → ${n}`);
    expect(increased).toEqual([]);
  });

  it("줄어든 위반은 기준선에 반영한다", () => {
    const decreased = Object.entries(baseline)
      .filter(([k, n]) => (current[k] ?? 0) < n)
      .map(([k, n]) => `${k}: ${n} → ${current[k] ?? 0}`);
    expect(decreased).toEqual([]);
  });
});
