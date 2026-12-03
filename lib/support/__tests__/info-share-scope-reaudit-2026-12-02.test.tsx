// @vitest-environment jsdom
/**
 * 정보 공유 범위판 독립 재감사 (2026-12-02 · 설계 `docs/audit/info-share-admin-ssot-audit-2026-12-01.md` §5-1 「밖으로 나감 0」) —
 * 1) 문의 시트: 주소 caseId 로 거래·배달 문의를 열면 안내만(내용·답변·처리 완료·담당 지정·읽음 없음)
 * 2) 이벤트 수정 범위판: 목록과 같은 서버 판정 밖이면 편집기 대신 안내
 * 4) 문의 탭 건수: 목록 API 가 같은 범위·같은 조건으로 탭별 건수를 함께 (탭별 개별 호출 제거)
 * 동작 시험 = 실제 함수·화면을 돌려 요청·화면을 확인.
 */
import "@/lib/i18n/admin-catalog";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/admin/community/support",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: { children: unknown; href: string } & Record<string, unknown>) => (
    <a href={href} {...rest}>
      {children as never}
    </a>
  ),
}));
vi.mock("@/components/i18n/AppLanguageProvider", () => ({
  useI18n: () => ({ t: (k: string) => k, safeT: (k: string) => k, tt: (k: string) => k, language: "ko" }),
}));
vi.mock("@/components/admin/access/use-admin-route-access", () => ({
  useAdminRouteAction: () => ({ allowed: true, reason: null }),
}));
vi.mock("@/lib/auth/get-current-user", () => ({
  getCurrentUser: () => ({ id: "admin-1" }),
}));
vi.mock("@/lib/admin/operator-ux/admin-confirm-action", () => ({
  confirmAdminAction: vi.fn(async () => ({ ok: true })),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CASE_ID = "11111111-1111-4111-8111-111111111111";

function caseRow(over: Record<string, unknown>) {
  return {
    id: CASE_ID,
    public_case_no: "SC-100",
    requester_user_id: "22222222-2222-4222-8222-222222222222",
    requester_display_name: "회원",
    requester_email: null,
    owner_store_name: null,
    category: "TRADE",
    subject: "거래 문의",
    reference_type: "TRADE_POST",
    reference_id: "33333333-3333-4333-8333-333333333333",
    status: "WAITING_ADMIN",
    assigned_admin_id: null,
    last_message_at: "2026-12-01T00:00:00.000Z",
    created_at: "2026-12-01T00:00:00.000Z",
    ...over,
  };
}

describe("1) 문의 시트 — 범위 밖 caseId 차단", () => {
  let host: HTMLDivElement;
  let root: Root;
  let calls: { url: string; method: string }[];

  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    calls = [];
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  async function openSheet(row: Record<string, unknown>) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url: String(url), method: init?.method ?? "GET" });
        return new Response(
          JSON.stringify({
            ok: true,
            case: row,
            messages: [
              {
                id: "m1",
                case_id: CASE_ID,
                sender_type: "MEMBER",
                message_type: "PUBLIC",
                body: "비밀 내용",
                created_at: "2026-12-01T00:00:00.000Z",
              },
            ],
          }),
          { status: 200 }
        );
      })
    );
    const { CommunitySupportCaseSheet } = await import("@/components/admin/community/support/CommunitySupportCaseSheet");
    await act(async () => {
      root.render(
        <CommunitySupportCaseSheet
          caseId={CASE_ID}
          onClose={() => {}}
          onChanged={() => {}}
          memberHref={(id) => `/admin/community/members/${id}`}
          referenceLink={() => null}
        />
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  it("거래 문의 id 로 열면 안내만 — 대화·답변·처리 완료·담당 지정 버튼 없음, 읽음(PATCH) 안 보냄", async () => {
    await openSheet(caseRow({}));
    const text = document.body.textContent ?? "";
    expect(document.querySelector("[data-community-support-out-of-scope]")).not.toBeNull();
    expect(text).toContain("admin_info_share_scope_support_not_in_scope");
    expect(text).not.toContain("비밀 내용");
    expect(document.querySelector("[data-community-support-sheet-send]")).toBeNull();
    expect(document.querySelector("[data-community-support-sheet-resolve]")).toBeNull();
    expect(document.querySelector("[data-community-support-sheet-assign]")).toBeNull();
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
  });

  it("정보 공유 문의(커뮤니티 글 참조)는 그대로 — 내용·버튼·읽음", async () => {
    // 정보 공유 5단계 B: 판정 = DB 트리거가 채운 service_domain
    await openSheet(caseRow({ category: "ACCOUNT", reference_type: "COMMUNITY_POST", service_domain: "community" }));
    expect(document.querySelector("[data-community-support-out-of-scope]")).toBeNull();
    expect(document.body.textContent ?? "").toContain("비밀 내용");
    expect(document.querySelector("[data-community-support-sheet-send]")).not.toBeNull();
    const patches = calls.filter((c) => c.method === "PATCH");
    expect(patches.length).toBeGreaterThan(0);
    // 서버도 범위를 검사하도록 모든 처리 요청에 scope=community
    expect(patches.every((c) => c.url.endsWith("?scope=community"))).toBe(true);
  });
});

describe("1) 범위 판정 — 목록과 같은 기준 (service_domain · 5단계 B)", () => {
  it("service_domain = community 만 범위 안 — 참조 추정·목록 API 질의 없음", async () => {
    const { resolveCommunitySupportCaseInScope } = await import("@/components/admin/community/support/CommunitySupportCaseSheet");
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    expect(await resolveCommunitySupportCaseInScope({ id: CASE_ID, service_domain: "community" })).toBe(true);
    expect(await resolveCommunitySupportCaseInScope({ id: CASE_ID, service_domain: "trade" })).toBe(false);
    // 예전 추정식에서 새던 것: 시작한 곳 기록 없는 충전 문의 · 참조 없는 신고 → 칸이 null 이라 범위 밖
    expect(await resolveCommunitySupportCaseInScope({ id: CASE_ID, service_domain: null })).toBe(false);
    expect(await resolveCommunitySupportCaseInScope({ id: CASE_ID })).toBe(false);
    expect(f).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

/** 질의마다 따로 호출을 적는 가짜 PostgREST */
function fakeSb() {
  const chains: Array<Array<[string, unknown[]]>> = [];
  const make = () => {
    const ops: Array<[string, unknown[]]> = [];
    chains.push(ops);
    const q: Record<string, unknown> = {};
    for (const m of ["select", "order", "eq", "in", "is", "lt", "or", "ilike", "range", "limit", "not", "neq", "gte"]) {
      q[m] = (...a: unknown[]) => {
        ops.push([m, a]);
        return q;
      };
    }
    q.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null, count: 3 }).then(ok);
    return q;
  };
  return { chains, sb: { from: () => make() } };
}

describe("4) 문의 탭 건수 — 같은 범위·같은 조건으로 서버가 함께 센다", () => {
  it("tabCounts: 탭마다 head count 1번, 모두 정보 공유 범위·검색 조건을 목록과 똑같이 건다", async () => {
    const { listSupportCasesForAdmin } = await import("@/lib/support/support-case-service");
    const f = await import("@/lib/support/support-community-filter");
    const { ADMIN_SUPPORT_TABS } = await import("@/lib/support/support-case-types");
    const { chains, sb } = fakeSb();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await listSupportCasesForAdmin(sb as any, { tab: "ACTIONABLE", scope: "community", kind: "appeal", search: CASE_ID, tabCounts: true });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.tabCounts).toEqual(Object.fromEntries(ADMIN_SUPPORT_TABS.map((t) => [t, 3])));
    const heads = chains.filter((ops) => ops.some(([m, a]) => m === "select" && (a[1] as { head?: boolean })?.head === true));
    // 어드민 감사 5단계 NS2: 지금 탭(ACTIONABLE)은 목록 total(같은 조건)로 채운다 — head count 는 나머지 탭만
    expect(heads).toHaveLength(ADMIN_SUPPORT_TABS.length - 1);
    const list = chains.find((ops) => ops.some(([m, a]) => m === "select" && a[0] === "*"))!;
    const orsOf = (ops: Array<[string, unknown[]]>) => ops.filter(([m]) => m === "or").map(([, a]) => String(a[0]));
    for (const ops of heads) {
      expect(orsOf(ops)).toEqual(orsOf(list));
      expect(orsOf(ops)).toContain(f.supportCommunityScopeOrFilter());
    }
    // 탭 상태만 다르다 — 「전체」는 상태 조건 없음
    const statusOf = (ops: Array<[string, unknown[]]>) => ops.find(([m, a]) => m === "in" && a[0] === "status")?.[1][1] ?? null;
    expect(heads.map(statusOf)).toContainEqual(null);
    expect(heads.map(statusOf)).not.toContainEqual(["OPEN", "WAITING_ADMIN"]);
    expect(list.some(([m, a]) => m === "in" && a[0] === "status" && JSON.stringify(a[1]) === JSON.stringify(["OPEN", "WAITING_ADMIN"]))).toBe(true);
  });

  it("tabCounts 가 없으면 건수 질의 없음 (공통 고객지원 화면 그대로)", async () => {
    const { listSupportCasesForAdmin } = await import("@/lib/support/support-case-service");
    const { chains, sb } = fakeSb();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await listSupportCasesForAdmin(sb as any, { tab: "ALL", scope: "community" });
    expect(chains).toHaveLength(1);
    expect(res.ok && "tabCounts" in res).toBe(false);
  });
});

describe("4) 목록 API — 범위 + tabCounts=1 일 때만 범위 건수, 그때 전체 counts 는 세지 않는다", () => {
  afterEach(() => {
    vi.resetModules();
    vi.doUnmock("@/lib/admin/require-admin-permission");
    vi.doUnmock("@/lib/supabase/try-supabase-server");
    vi.doUnmock("@/lib/support/support-case-service");
  });

  async function loadRoute() {
    const list = vi.fn(async (_sb: unknown, input: { tabCounts?: boolean }) => ({
      ok: true as const,
      cases: [],
      total: 0,
      limit: 50,
      offset: 0,
      ...(input.tabCounts ? { tabCounts: { ACTIONABLE: 1, WAITING_USER: 2, RESOLVED: 3, ARCHIVED: 0, ALL: 6 } } : {}),
    }));
    const counts = vi.fn(async () => ({ ACTIONABLE: 9, WAITING_USER: 9, RESOLVED: 9, ARCHIVED: 9, ALL: 9 }));
    vi.doMock("@/lib/admin/require-admin-permission", () => ({
      requireAdminPermission: async () => ({ ok: true, actor: { userId: "admin-1" } }),
    }));
    vi.doMock("@/lib/supabase/try-supabase-server", () => ({ tryCreateSupabaseServiceClient: () => ({}) }));
    vi.doMock("@/lib/support/support-case-service", () => ({
      listSupportCasesForAdmin: list,
      countSupportCasesByTab: counts,
      enrichSupportCasesForAdminDisplay: async () => [],
    }));
    const { GET } = await import("@/app/api/admin/support/cases/route");
    const { NextRequest } = await import("next/server");
    const call = async (qs: string) => (await GET(new NextRequest(`http://x/api/admin/support/cases?${qs}`))).json();
    return { list, counts, call };
  }

  it("group=community&tabCounts=1 → tabCounts 응답 · 전체 counts 질의 없음", async () => {
    const { list, counts, call } = await loadRoute();
    const j = await call("group=community&tab=ACTIONABLE&tabCounts=1");
    expect(j.tabCounts).toEqual({ ACTIONABLE: 1, WAITING_USER: 2, RESOLVED: 3, ARCHIVED: 0, ALL: 6 });
    expect(list.mock.calls[0][1].tabCounts).toBe(true);
    expect(counts).not.toHaveBeenCalled();
  });

  // 어드민 감사 5단계 NS2: 공통 고객센터도 tabCounts=1 이면 같은 조건의 탭 숫자 (전체 counts 는 세지 않음)
  it("범위 없는 공통 화면도 tabCounts=1 → tabCounts 응답 · 전체 counts 질의 없음", async () => {
    const { list, counts, call } = await loadRoute();
    const j = await call("tab=ALL&audience=MEMBER&tabCounts=1");
    expect(j.tabCounts).toEqual({ ACTIONABLE: 1, WAITING_USER: 2, RESOLVED: 3, ARCHIVED: 0, ALL: 6 });
    expect(list.mock.calls[0][1]).toMatchObject({ tabCounts: true, audience: "MEMBER" });
    expect(counts).not.toHaveBeenCalled();
  });

  it("tabCounts 없는 옛 호출은 전체 counts 그대로", async () => {
    const { counts, call } = await loadRoute();
    const j = await call("tab=ALL");
    expect(j.counts).toBeTruthy();
    expect("tabCounts" in j).toBe(false);
    expect(counts).toHaveBeenCalledTimes(1);
  });
});

describe("2) 이벤트 수정 범위판 — 쓰기 API 와 같은 서버 판정 (D7 재감사 2)", () => {
  afterEach(() => {
    vi.resetModules();
    vi.doUnmock("@/lib/admin/get-optional-admin-user-id-cached");
    vi.doUnmock("@/lib/supabase/try-supabase-server");
    vi.doUnmock("@/lib/platform-events/admin-event-domain-scope");
  });

  /** 가짜 DB — 이 이벤트의 노출 설정 행 · 이벤트 상태 */
  function fakeSb(dist: Record<string, unknown>[], event: Record<string, unknown> | null, audit: Record<string, unknown>[]) {
    return {
      from(table: string) {
        const result =
          table === "platform_events"
            ? { data: event, error: null }
            : table === "audit_logs"
              ? { data: audit, error: null }
              : { data: dist, error: null };
        const chain: Record<string, unknown> = {
          select: () => chain,
          eq: () => chain,
          in: () => chain,
          limit: () => chain,
          maybeSingle: async () => result,
          then: (res: (v: unknown) => unknown) => Promise.resolve(result).then(res),
        };
        return chain;
      },
    };
  }

  async function verdictFor(
    eventId: string,
    scoped: unknown,
    opts: {
      adminId?: string | null;
      dist?: Record<string, unknown>[];
      event?: Record<string, unknown> | null;
      audit?: Record<string, unknown>[];
    } = {}
  ) {
    vi.resetModules();
    const loader = vi.fn(async () => scoped);
    const adminId = opts.adminId === undefined ? "admin-1" : opts.adminId;
    vi.doMock("@/lib/admin/get-optional-admin-user-id-cached", () => ({ getOptionalAdminUserIdCached: async () => adminId }));
    vi.doMock("@/lib/supabase/try-supabase-server", () => ({
      tryCreateSupabaseServiceClient: () =>
        fakeSb(opts.dist ?? [], opts.event ?? { status: "draft", published_at: null }, opts.audit ?? [{ id: "a1" }]),
    }));
    vi.doMock("@/lib/platform-events/admin-event-domain-scope", () => ({ loadPlatformEventIdsForDomainScope: loader }));
    const { default: Page } = await import("@/app/admin/community/events/[eventId]/page");
    const el = (await Page({ params: Promise.resolve({ eventId }) })) as { props: { scopeVerdict: string; lockedDomain: string } };
    return { verdict: el.props.scopeVerdict, loader };
  }

  it("켜진 정보 공유 배너 = in · 다른 도메인 = out · 범위판에서 만든 신호 없는 미게시 초안 = in · 신호 없는 게시 이벤트 = out · 판정 실패 = unknown", async () => {
    const out = await verdictFor("ev-delivery", { ok: true, ids: ["ev-global"], matchedIds: [] });
    expect(out.verdict).toBe("out");
    expect(out.loader).toHaveBeenCalledWith(expect.anything(), "community");
    expect(
      (await verdictFor("ev-1", { ok: true, ids: [], matchedIds: [] }, { dist: [{ channel: "banner", enabled: true, config: { domain: "community" } }] }))
        .verdict
    ).toBe("in");
    expect((await verdictFor("ev-global", { ok: true, ids: ["ev-global"], matchedIds: [] })).verdict).toBe("in");
    // 범위판에서 만든 표시(만들기 감사 줄)가 없는 초안 = 다른 관리자 초안 → out
    expect((await verdictFor("ev-global", { ok: true, ids: ["ev-global"], matchedIds: [] }, { audit: [] })).verdict).toBe("out");
    expect(
      (await verdictFor("ev-global", { ok: true, ids: ["ev-global"], matchedIds: [] }, { event: { status: "published", published_at: "2026-12-01" } }))
        .verdict
    ).toBe("out");
    expect((await verdictFor("ev-global", { ok: false, error: "x" })).verdict).toBe("unknown");
    expect((await verdictFor("ev-global", { ok: true, ids: ["ev-global"], matchedIds: [] }, { adminId: null })).verdict).toBe("unknown");
  });
});
