/**
 * 어드민 감사 9단계 — 레거시·과다 호출 정리 계약 (설계 §3-8 L1~L6 · §3-4 NS1·NS8 · §3-5 SY8 · §5-9 · 결정 3).
 *
 * - L1 옛 방 목록 `?domain=` 경로 삭제 (400, DB 를 읽지 않음)
 * - L2 앱이 읽지 않는 설정 화면 3개(노출 점수·홈 피드·맞춤 피드) 삭제 — 표 데이터는 그대로, 옛 주소는 광고 묶음으로 이동
 * - L3 옛 store-point-ledger API·부품 삭제
 * - L4 안 쓰는 관리자 부품 0개 (래칫)
 * - L6 이동만 하는 화면 = next.config redirects (`config/admin-legacy-redirects.json`) 한 곳
 * - NS1 옛 소리 설정 route 삭제
 * - NS8 보낸 알림 목록 이름 = 목록 응답 · 발송 내역 = 고른 출처만 · 일괄 보관 = 요청 1번
 * - SY8 서버 오류 원문 비노출
 */
import "@/lib/i18n/admin-catalog"; // 알림 목록 탭 문구(admin_) 조회 — 어드민 문구 등록
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ROOT = process.cwd();
const exists = (rel: string) => fs.existsSync(path.join(ROOT, rel));
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

/* ------------------------------------------------------------------ 가짜 DB */

type Call = { table: string; method: string; args: unknown[] };
const calls: Call[] = [];
const tableResults = new Map<string, { data: unknown; error: unknown; count?: number | null }>();

function builder(table: string) {
  const target: Record<string, unknown> = {};
  const proxy: unknown = new Proxy(target, {
    get(_t, prop: string) {
      if (prop === "then") {
        const r = tableResults.get(table) ?? { data: [], error: null, count: 0 };
        return (resolve: (v: unknown) => void) => resolve(r);
      }
      return (...args: unknown[]) => {
        calls.push({ table, method: prop, args });
        return proxy;
      };
    },
  });
  return proxy;
}
const fakeSb = {
  from: (table: string) => {
    calls.push({ table, method: "from", args: [] });
    return builder(table);
  },
  rpc: (name: string) => {
    calls.push({ table: `rpc:${name}`, method: "rpc", args: [] });
    return builder(`rpc:${name}`);
  },
};
const tablesRead = () => [...new Set(calls.filter((c) => c.method === "from").map((c) => c.table))].sort();

vi.mock("@/lib/chat/supabase-server", () => ({ getSupabaseServer: () => fakeSb }));
vi.mock("@/lib/admin/chat-admin/chat-admin-guards", () => ({
  requireChatAdmin: async () => ({ ok: true }),
  requireTradeChatAdmin: async () => ({ ok: true }),
  requireAnyAdminPermission: async () => ({ ok: true }),
}));

beforeEach(() => {
  calls.length = 0;
  tableResults.clear();
});

/* ------------------------------------------------------------------ L1 */

describe("L1 옛 방 목록 ?domain= 경로 삭제", () => {
  it.each(["general_direct", "group", "store_order"])("?domain=%s → 400, DB 를 읽지 않음", async (domain) => {
    const { GET } = await import("@/app/api/admin/community-messenger/rooms/route");
    const { NextRequest } = await import("next/server");
    const res = await GET(new NextRequest(`https://x.test/api/admin/community-messenger/rooms?domain=${domain}`));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok?: boolean; error?: string; rooms?: unknown };
    expect(body.ok).toBe(false);
    expect(body.rooms).toBeUndefined();
    expect(calls).toEqual([]);
  });

  it("route 에 옛 목록 함수가 없다", () => {
    const src = read("app/api/admin/community-messenger/rooms/route.ts");
    expect(src).not.toContain("listAdminCommunityMessengerRoomsByDomain");
    expect(src).not.toContain("isAdminCmDomainListDomain");
  });

  it("부르는 화면 0곳 — ?domain= 으로 방 목록을 부르는 코드 없음", () => {
    const hits = scanSources(["app", "components", "lib", "hooks"], (rel, src) =>
      /community-messenger\/rooms\?domain=/.test(src) && !isTestFile(rel)
    );
    expect(hits).toEqual([]);
  });
});

/* ------------------------------------------------------------------ L2 */

const L2_DELETED = [
  "app/admin/exposure-policies",
  "app/admin/home-feed",
  "app/admin/personalized-feed",
  "app/api/admin/exposure-policies",
  "app/api/admin/home-feed-policies",
  "app/api/admin/personalized-feed-policies",
  "components/admin/exposure",
  "components/admin/home-feed",
  "components/admin/personalized-feed",
  "lib/exposure/exposure-score-policies-db.ts",
  "lib/home-feed/home-feed-db.ts",
  "lib/personalized-feed/personalized-feed-db.ts",
];

describe("L2 앱이 읽지 않는 설정 화면 3개 삭제 (결정 3)", () => {
  it("화면·API·db 파일이 없다", () => {
    expect(L2_DELETED.filter(exists)).toEqual([]);
  });

  it("앱 쪽에서 그 설정(표·설정 키)을 읽는 곳 0곳", () => {
    /**
     * 자료 보관 SSOT(`retention-policy.ts`)의 「표 분류」 줄은 읽기가 아니다 — 운영에 남은 기록 표를 빠짐없이 분류해야 해서
     * (재감사 v2 §2-7 · retention-policy-coverage.test.ts) `{ table: "…", reasonKey }` 줄만 빼고 센다.
     */
    const NAME = /exposure_score_policies|exposure_policy_logs|home_feed_bundle_v1|personalized_feed_bundle_v1/;
    const hits = scanSources(["app", "components", "lib", "hooks", "services"], (rel, src) => {
      if (isTestFile(rel)) return false;
      const lines = src.split("\n").filter((l) => NAME.test(l));
      if (rel.replace(/\\/g, "/") === "lib/data-retention/retention-policy.ts") {
        return lines.some((l) => !/^\s*\{ table: "[a-z_]+", reasonKey: "admin_data_retention_excluded_[a-z_]+" \},?\s*$/.test(l));
      }
      return lines.length > 0;
    });
    expect(hits).toEqual([]);
  });

  it("옛 주소 3개는 광고 묶음으로 이동한다 (원래 메뉴 묶음 = 광고)", () => {
    const rules = legacyRedirectRules();
    for (const source of ["/admin/exposure-policies", "/admin/home-feed", "/admin/personalized-feed"]) {
      expect({ source, destination: rules.get(source)?.destination }).toEqual({ source, destination: "/admin/advertising" });
    }
  });
});

/* ------------------------------------------------------------------ L3 */

describe("L3 옛 store-point-ledger API·부품 삭제", () => {
  it("route·부품·부품 전용 lib 가 없다", () => {
    expect(
      [
        "app/api/admin/store-point-ledger",
        "components/admin/store-points/AdminStorePointLedgerByDatePage.tsx",
        "lib/stores/group-store-point-ledger-by-date.ts",
      ].filter(exists)
    ).toEqual([]);
  });
  it("부르는 코드 0곳", () => {
    const hits = scanSources(["app", "components", "lib", "hooks"], (rel, src) =>
      !isTestFile(rel) && src.includes("/api/admin/store-point-ledger")
    );
    expect(hits).toEqual([]);
  });
});

/* ------------------------------------------------------------------ L4 */

/**
 * 통화 변경 규정(AGENTS.md) — 통화 파일은 안 쓰여도 9단계에서 지우지 않는다. 지우려면 통화 설계·Owner 승인 먼저.
 */
const UNUSED_ADMIN_ALLOWLIST = new Set<string>([
  "components/admin/settings/_quarantine/AdminMessengerCallSoundsSection.deprecated.tsx",
]);

describe("L4 안 쓰는 관리자 부품 0개 (래칫)", () => {
  it("components/admin/** 의 모든 파일은 시험이 아닌 코드에서 import 된다", () => {
    const unused = findUnusedFiles("components/admin/").filter((f) => !UNUSED_ADMIN_ALLOWLIST.has(f));
    expect(unused).toEqual([]);
  });

  it("이전 단계에서 넘긴 안 쓰는 코드가 없다", () => {
    expect(
      [
        "components/admin/delivery-orders/AdminOrderChatList.tsx",
        "components/admin/platform-promotion/AdminPromotionLandingClient.tsx",
        "components/admin/ads/AdminAdvertisingWorkspace.tsx",
        "components/admin/ui/AdminControlPlaneChrome.tsx",
        "app/api/admin/order-chats/route.ts",
      ].filter(exists)
    ).toEqual([]);
    expect(read("lib/perf/request-budget.ts")).not.toMatch(/"\/api\/admin\/order-chats":/);
    // 주문 한 건 채팅 보기 API 는 그대로 쓴다
    expect(exists("app/api/admin/order-chats/[orderId]/route.ts")).toBe(true);
  });

  it("admin_menu_promotion 계열 문구 키는 코드에서 쓰는 것만 카탈로그에 남는다", () => {
    const catalogKeys = new Set<string>();
    walk("lib/i18n/catalog", (rel) => {
      for (const m of read(rel).matchAll(/^\s+(admin_menu_promotion(?:_[a-z0-9_]+)?):/gm)) catalogKeys.add(m[1]!);
    });
    const code = scanSources(["app", "components", "lib", "hooks"], (rel) => !isTestFile(rel) && !rel.startsWith("lib/i18n/catalog/"))
      .map(read)
      .join("\n");
    const unused = [...catalogKeys].filter((k) => !new RegExp(`["'\`]${k}["'\`]`).test(code)).sort();
    expect(unused).toEqual([]);
    for (const gone of ["admin_menu_promotion", "admin_menu_promotion_home", "admin_menu_promotion_intro", "admin_menu_promotion_banners"]) {
      expect(catalogKeys.has(gone)).toBe(false);
    }
  });
});

/* ------------------------------------------------------------------ L6 */

type RedirectRule = { source: string; destination: string; permanent: boolean };

function legacyRedirectRules(): Map<string, RedirectRule> {
  const file = "config/admin-legacy-redirects.json";
  if (!exists(file)) return new Map();
  const rows = JSON.parse(read(file)) as RedirectRule[];
  return new Map(rows.map((r) => [r.source, r]));
}

/** 이동만 하는 화면 판별 — 본문이 redirect/permanentRedirect 한 번뿐이고 도착이 문자열 그대로(쿼리·경로 조립 없음) */
function isStaticRedirectOnlyPage(src: string): boolean {
  const s = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const calls = s.match(/\b(?:redirect|permanentRedirect)\(/g) ?? [];
  if (calls.length !== 1) return false;
  if (/<[A-Za-z]/.test(s) || /\bif\s*\(/.test(s) || /searchParams|\bparams\b/.test(s)) return false;
  return /\b(?:redirect|permanentRedirect)\(\s*["'][^"'`$]*["']\s*\)/.test(s);
}

describe("L6 이동만 하는 화면 = next.config redirects 한 곳", () => {
  it("next.config 가 이동 표를 그대로 싣는다", () => {
    const src = read("next.config.js");
    expect(src).toContain('require("./config/admin-legacy-redirects.json")');
    expect(legacyRedirectRules().size).toBeGreaterThan(40);
  });

  it("이동 표의 옛 주소에는 화면 파일이 없다 (표와 화면 이중 정의 금지)", () => {
    const withPage = [...legacyRedirectRules().keys()].filter((source) => {
      if (source.includes(":")) {
        const rel = `app${source.replace(/:([A-Za-z]+)/g, "[$1]")}/page.tsx`;
        return exists(rel);
      }
      return exists(`app${source}/page.tsx`);
    });
    expect(withPage).toEqual([]);
  });

  it("app/admin 에 문자열 그대로 이동만 하는 page.tsx 가 남지 않는다 (통화 화면 경로 제외)", () => {
    const left: string[] = [];
    walk("app/admin", (rel) => {
      if (!/\/page\.tsx$/.test(rel)) return;
      if (rel.startsWith("app/admin/chats/calls/")) return; // 통화 변경 규정 — 통화 화면 경로는 그대로
      if (isStaticRedirectOnlyPage(read(rel))) left.push(rel);
    });
    expect(left).toEqual([]);
  });

  it("도착 주소는 화면이 있거나(정적·동적 세그먼트) 다른 이동 규칙이다", () => {
    const rules = legacyRedirectRules();
    const missing: string[] = [];
    for (const r of rules.values()) {
      const p = r.destination.split("?")[0]!;
      if (rules.has(p)) continue;
      if (!routeExists(p)) missing.push(`${r.source} → ${r.destination}`);
    }
    expect(missing).toEqual([]);
  });

  it("옛 주소 이동 계약(4단계) — 표에 있는 메뉴 옛 주소는 page 또는 next.config 하나로만 이동한다", async () => {
    const { ADMIN_MENU_LEGACY_REDIRECTS } = await import("@/lib/admin/admin-menu-legacy-redirects");
    const rules = legacyRedirectRules();
    for (const r of ADMIN_MENU_LEGACY_REDIRECTS) {
      if (r.page) {
        expect({ from: r.from, page: exists(r.page), config: rules.has(r.from) }).toEqual({ from: r.from, page: true, config: false });
      } else {
        expect({ from: r.from, to: rules.get(r.from)?.destination }).toEqual({ from: r.from, to: r.to });
      }
    }
  });
});

/* ------------------------------------------------------------------ NS1 */

describe("NS1 부르는 곳 없는 옛 소리 설정 route 삭제", () => {
  it("route 가 없고 소리 SSOT 검사 목록에서도 빠졌다", () => {
    expect(exists("app/api/admin/notification-settings")).toBe(false);
    const script = read("scripts/verify-notification-sound-ssot-contract.mjs");
    expect(script).not.toMatch(/for \(const p of \[[^\]]*notification-settings/);
    expect(script).toContain('fail("app/api/admin/notification-settings/route.ts must stay deleted');
  });
});

/* ------------------------------------------------------------------ NS8 */

describe("NS8 알림 화면 과다 호출", () => {
  it("보낸 알림 목록 화면은 이름 표시용으로 문의·이벤트 전체를 읽지 않는다 (요청 3 → 1)", () => {
    const src = read("components/admin/notifications/AdminNotificationCampaignsPage.tsx");
    expect(src).not.toContain('fetch("/api/admin/app-notices"');
    expect(src).not.toContain('fetch("/api/admin/platform-events"');
    expect(src).toContain("link_label");
  });

  it("목록 API 는 쪽 안의 연결 글·이벤트 이름을 붙여 돌려준다 — 연결 없으면 읽지 않음", async () => {
    const { listAdminNotificationCampaigns } = await import("@/lib/admin/notification-campaigns/campaign-list-service");
    const { parseCampaignListQuery } = await import("@/lib/admin/notification-campaigns/campaign-status-machine");
    tableResults.set("admin_notification_campaigns", {
      data: [{ id: "c1", status: "sent", target_payload: {} }],
      error: null,
      count: 1,
    });
    await listAdminNotificationCampaigns(fakeSb as never, parseCampaignListQuery(new URLSearchParams()));
    expect(tablesRead()).not.toContain("app_notices");
    expect(tablesRead()).not.toContain("platform_events");

    calls.length = 0;
    tableResults.set("admin_notification_campaigns", {
      data: [
        { id: "c1", status: "sent", target_payload: { platform_event_id: "ev1" } },
        { id: "c2", status: "sent", target_payload: { appNoticeId: "n1" } },
      ],
      error: null,
      count: 2,
    });
    tableResults.set("platform_events", { data: [{ id: "ev1", title: "이벤트" }], error: null });
    tableResults.set("app_notices", { data: [{ id: "n1", title: "공지", content_type: "notice" }], error: null });
    const res = await listAdminNotificationCampaigns(fakeSb as never, parseCampaignListQuery(new URLSearchParams()));
    expect(calls.filter((c) => c.method === "from" && c.table === "platform_events")).toHaveLength(1);
    expect(calls.filter((c) => c.method === "from" && c.table === "app_notices")).toHaveLength(1);
    if (!res.ok) throw new Error("list failed");
    const byId = new Map(res.campaigns.map((c) => [c.id, c.link_label]));
    expect(byId.get("c1")).toEqual({ kind: "event", id: "ev1", title: "이벤트", content_type: null });
    expect(byId.get("c2")).toEqual({ kind: "content", id: "n1", title: "공지", content_type: "notice" });
  });

  it("발송 내역은 고른 출처만 읽는다 (직접 보냄 = 캠페인 표만)", async () => {
    const { listNotificationHistory } = await import("@/lib/admin/notification-history/history-service.server");
    await listNotificationHistory(fakeSb as never, { source: "direct", page: 1, pageSize: 20 });
    expect(tablesRead()).toEqual(["admin_notification_campaigns"]);

    calls.length = 0;
    await listNotificationHistory(fakeSb as never, { source: "test_push", page: 1, pageSize: 20 });
    expect(tablesRead()).toEqual(["notification_events"]);

    calls.length = 0;
    await listNotificationHistory(fakeSb as never, { source: "app_release", page: 1, pageSize: 20 });
    expect(tablesRead()).toEqual(["app_releases", "notification_events"]);
  });

  it("일괄 보관은 요청 1번 (건마다 요청하지 않음)", () => {
    const src = read("components/admin/notifications/AdminNotificationCampaignsPage.tsx");
    expect(src).toContain("/api/admin/notification-campaigns/bulk-actions");
    expect(src).not.toMatch(/for \(const id of ids\)\s*\{\s*const res = await fetch/);
    expect(exists("app/api/admin/notification-campaigns/bulk-actions/route.ts")).toBe(true);
  });
});

/* ------------------------------------------------------------------ SY8 */

/** 통화 변경 규정 — 통화 route 는 9단계에서 고치지 않는다 (보고만). */
const isCallRoute = (rel: string) => /\/calls?(\/|-|\b)|call-|messenger-call/.test(rel);

describe("SY8 서버 오류 원문 비노출", () => {
  it("관리자 route 가 DB·예외 원문(`*.message`)을 오류 응답에 싣지 않는다 (통화 route 제외)", () => {
    const leaks: string[] = [];
    walk("app/api/admin", (rel) => {
      if (!rel.endsWith("route.ts") || isCallRoute(rel)) return;
      const src = read(rel);
      // `adsClientSafeErrorCode(x.message)` 는 고정 코드로 바꾸는 공용 함수 — 원문이 나가지 않는다
      const scrubbed = src.replace(/adsClientSafeErrorCode\([^)]*\)/g, "SAFE");
      // 오류 객체(…err·…error·e)의 원문만 본다 — 입력 검사 결과(checked.message 등 업무 안내)는 대상 밖
      const ERR = String.raw`(?:\b\w*(?:[eE]rr(?:or)?)|\be|\([^()]*as Error\))\??\.message\b`;
      const re = new RegExp(String.raw`(?:NextResponse\.json|jsonError)\(\s*(?:\{[^{}]*?\berror:\s*[^,}]*?` + ERR + "|[^,)]*?" + ERR + ")");
      if (re.test(scrubbed)) leaks.push(rel);
      if (/clientSafeInternalErrorMessage\(/.test(src)) leaks.push(`${rel} (clientSafeInternalErrorMessage)`);
    });
    expect(leaks).toEqual([]);
  });

  it("로그인 수단 설정 — 읽기 실패 원문이 응답에 나가지 않는다 (운영 밖에서도)", async () => {
    vi.resetModules();
    vi.doMock("@/lib/admin/require-admin-permission", () => ({
      requireAdminPermission: async () => ({ ok: true, sb: fakeSb, actor: { userId: "a" } }),
    }));
    vi.doMock("@/lib/auth/login-settings", () => ({
      loadAuthLoginSettings: async () => {
        throw new Error('relation "auth_login_settings" does not exist — secret detail');
      },
    }));
    const mod = await import("@/app/api/admin/auth-settings/route");
    const res = await mod.GET();
    const text = await res.text();
    expect(res.status).toBe(500);
    expect(text).not.toContain("secret detail");
    expect(text).not.toContain("auth_login_settings");
    vi.doUnmock("@/lib/admin/require-admin-permission");
    vi.doUnmock("@/lib/auth/login-settings");
  });
});

describe("SY8 감사 기록 실패를 삼키지 않는다", () => {
  it("감사 표가 없어 못 남겨도 로그를 남긴다", async () => {
    const { appendAuditLog } = await import("@/lib/audit/append-audit-log");
    tableResults.set("audit_logs", { data: null, error: { message: 'relation "audit_logs" does not exist' } });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await appendAuditLog(fakeSb as never, { actor_type: "admin", target_type: "t", target_id: "1", action: "x.update" });
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

/* ------------------------------------------------------------------ helpers */

function isTestFile(rel: string): boolean {
  return /__tests__\/|\.test\.|\.spec\.|^tests\//.test(rel);
}

function walk(dir: string, fn: (rel: string) => void): void {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return;
  for (const name of fs.readdirSync(abs)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const rel = `${dir}/${name}`;
    const st = fs.statSync(path.join(ROOT, rel));
    if (st.isDirectory()) walk(rel, fn);
    else fn(rel);
  }
}

const SRC_EXT = /\.(?:ts|tsx|js|jsx|mjs|cjs)$/;

function scanSources(dirs: string[], match: (rel: string, src: string) => boolean): string[] {
  const out: string[] = [];
  for (const d of dirs) walk(d, (rel) => {
    if (SRC_EXT.test(rel) && match(rel, read(rel))) out.push(rel);
  });
  return out.sort();
}

function routeExists(urlPath: string): boolean {
  const segs = urlPath.replace(/^\//, "").split("/");
  const go = (dir: string, i: number): boolean => {
    if (i === segs.length) return exists(`${dir}/page.tsx`);
    const exact = `${dir}/${segs[i]}`;
    if (fs.existsSync(path.join(ROOT, exact)) && go(exact, i + 1)) return true;
    const abs = path.join(ROOT, dir);
    if (!fs.existsSync(abs)) return false;
    return fs
      .readdirSync(abs)
      .filter((n) => /^\[[^\].]+\]$/.test(n))
      .some((n) => go(`${dir}/${n}`, i + 1));
  };
  return go("app", 0) || go("app/(main)", 0);
}

const IMPORT_RE =
  /(?:import|export)\s[^'"`]*?from\s*["']([^"']+)["']|import\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)|require\(\s*["']([^"']+)["']\s*\)/g;
const RESOLVE_EXT = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"];

/** prefix 아래 파일 중 시험이 아닌 코드 어디에서도 import 되지 않는 파일 (정적 import·export from·import()·require). */
function findUnusedFiles(prefix: string): string[] {
  const files: string[] = [];
  for (const d of ["app", "components", "lib", "hooks", "contexts", "services", "repositories", "types", "config", "scripts"]) {
    walk(d, (rel) => {
      if (SRC_EXT.test(rel)) files.push(rel);
    });
  }
  for (const f of ["proxy.ts", "instrumentation.ts", "instrumentation-client.ts", "next.config.js"]) if (exists(f)) files.push(f);
  const set = new Set(files);
  const resolve = (from: string, spec: string): string | null => {
    let base: string;
    if (spec.startsWith("@/")) base = spec.slice(2);
    else if (spec.startsWith(".")) base = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
    else return null;
    for (const c of [base, ...RESOLVE_EXT.map((e) => base + e), ...RESOLVE_EXT.map((e) => `${base}/index${e}`)]) {
      if (set.has(c)) return c;
    }
    return null;
  };
  const used = new Set<string>();
  for (const f of files) {
    if (isTestFile(f)) continue;
    const src = read(f);
    for (const m of src.matchAll(IMPORT_RE)) {
      const r = resolve(f, m[1] ?? m[2] ?? m[3] ?? m[4] ?? "");
      if (r && r !== f) used.add(r);
    }
  }
  return files.filter((f) => f.startsWith(prefix) && !isTestFile(f) && !used.has(f)).sort();
}
