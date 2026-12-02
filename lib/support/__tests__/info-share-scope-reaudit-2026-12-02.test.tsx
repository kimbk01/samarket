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
    await openSheet(caseRow({ category: "ACCOUNT", reference_type: "COMMUNITY_POST" }));
    expect(document.querySelector("[data-community-support-out-of-scope]")).toBeNull();
    expect(document.body.textContent ?? "").toContain("비밀 내용");
    expect(document.querySelector("[data-community-support-sheet-send]")).not.toBeNull();
    expect(calls.some((c) => c.method === "PATCH")).toBe(true);
  });
});

describe("1) 범위 판정 — 목록과 같은 기준", () => {
  it("상위노출 주문 참조가 아니면 메모리 판정 (요청 없음)", async () => {
    const { resolveCommunitySupportCaseInScope } = await import("@/components/admin/community/support/CommunitySupportCaseSheet");
    const f = vi.fn();
    expect(await resolveCommunitySupportCaseInScope({ id: CASE_ID, category: "TRADE", reference_type: "TRADE_POST" }, f)).toBe(false);
    expect(await resolveCommunitySupportCaseInScope({ id: CASE_ID, category: "ORDER", reference_type: "STORE_ORDER" }, f)).toBe(false);
    expect(await resolveCommunitySupportCaseInScope({ id: CASE_ID, category: "REPORT", reference_type: null }, f)).toBe(true);
    expect(await resolveCommunitySupportCaseInScope({ id: CASE_ID, category: "ACCOUNT", reference_type: "COMMUNITY_SANCTION" }, f)).toBe(true);
    expect(f).not.toHaveBeenCalled();
  });

  it("상위노출 주문 참조는 목록 API(group=community)에 그 id 로 물어 본다 — 없으면 밖, 실패면 null", async () => {
    const { resolveCommunitySupportCaseInScope } = await import("@/components/admin/community/support/CommunitySupportCaseSheet");
    const promo = { id: CASE_ID, category: "AD", reference_type: "POINT_PROMOTION_ORDER" };
    const urls: string[] = [];
    const reply = (body: unknown, status = 200) =>
      vi.fn(async (u: string) => {
        urls.push(String(u));
        return new Response(JSON.stringify(body), { status });
      }) as unknown as typeof fetch;
    expect(await resolveCommunitySupportCaseInScope(promo, reply({ ok: true, cases: [] }))).toBe(false);
    expect(await resolveCommunitySupportCaseInScope(promo, reply({ ok: true, cases: [{ id: CASE_ID }] }))).toBe(true);
    expect(await resolveCommunitySupportCaseInScope(promo, reply({ ok: false }, 500))).toBeNull();
    const qs = new URLSearchParams(urls[0].split("?")[1]);
    expect(qs.get("group")).toBe("community");
    expect(qs.get("search")).toBe(CASE_ID);
    expect(qs.get("tab")).toBe("ALL");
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
    expect(heads).toHaveLength(ADMIN_SUPPORT_TABS.length);
    const list = chains.find((ops) => ops.some(([m, a]) => m === "select" && a[0] === "*"))!;
    const orsOf = (ops: Array<[string, unknown[]]>) => ops.filter(([m]) => m === "or").map(([, a]) => String(a[0]));
    for (const ops of heads) {
      expect(orsOf(ops)).toEqual(orsOf(list));
      expect(orsOf(ops)).toContain(f.supportCommunityScopeOrFilter());
    }
    // 탭 상태만 다르다 — 「전체」는 상태 조건 없음
    const statusOf = (ops: Array<[string, unknown[]]>) => ops.find(([m, a]) => m === "in" && a[0] === "status")?.[1][1] ?? null;
    expect(heads.map(statusOf)).toContainEqual(null);
    expect(heads.map(statusOf)).toContainEqual(["OPEN", "WAITING_ADMIN"]);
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

  it("범위 없는 공통 화면은 tabCounts=1 이어도 응답 그대로 (counts 있음 · tabCounts 없음)", async () => {
    const { counts, call } = await loadRoute();
    const j = await call("tab=ALL&tabCounts=1");
    expect(j.counts).toBeTruthy();
    expect("tabCounts" in j).toBe(false);
    expect(counts).toHaveBeenCalledTimes(1);
  });
});

describe("2) 이벤트 수정 범위판 — 목록과 같은 서버 판정", () => {
  afterEach(() => {
    vi.resetModules();
    vi.doUnmock("@/lib/admin/get-optional-admin-user-id-cached");
    vi.doUnmock("@/lib/supabase/try-supabase-server");
    vi.doUnmock("@/lib/platform-events/admin-event-domain-scope");
  });

  async function verdictFor(eventId: string, scoped: unknown, adminId: string | null = "admin-1") {
    vi.resetModules();
    const loader = vi.fn(async () => scoped);
    vi.doMock("@/lib/admin/get-optional-admin-user-id-cached", () => ({ getOptionalAdminUserIdCached: async () => adminId }));
    vi.doMock("@/lib/supabase/try-supabase-server", () => ({ tryCreateSupabaseServiceClient: () => ({}) }));
    vi.doMock("@/lib/platform-events/admin-event-domain-scope", () => ({ loadPlatformEventIdsForDomainScope: loader }));
    const { default: Page } = await import("@/app/admin/community/events/[eventId]/page");
    const el = (await Page({ params: Promise.resolve({ eventId }) })) as { props: { scopeVerdict: string; lockedDomain: string } };
    return { verdict: el.props.scopeVerdict, loader };
  }

  it("판정 목록(community)에 없는 이벤트(배달 전용) = out · 있으면 in · 판정 실패 = unknown", async () => {
    const out = await verdictFor("ev-delivery", { ok: true, ids: ["ev-global"] });
    expect(out.verdict).toBe("out");
    expect(out.loader).toHaveBeenCalledWith(expect.anything(), "community");
    expect((await verdictFor("ev-global", { ok: true, ids: ["ev-global"] })).verdict).toBe("in");
    expect((await verdictFor("ev-global", { ok: false, error: "x" })).verdict).toBe("unknown");
    expect((await verdictFor("ev-global", { ok: true, ids: ["ev-global"] }, null)).verdict).toBe("unknown");
  });
});
