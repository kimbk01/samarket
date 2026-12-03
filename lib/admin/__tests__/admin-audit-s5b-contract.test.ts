/**
 * 어드민 감사 5단계 B 묶음 (신고·제재·회원·고객센터) — G5·G6·G7·G8·NS2·NS7 계약.
 * 설계 docs/audit/admin-full-audit-2026-12-03.md §5-5 (저장소 밖 문서).
 * 행동 시험(순수 함수·가짜 DB) + 구조 확인(파일·문구 키).
 */
import "@/lib/i18n/admin-catalog";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { translate } from "@/lib/i18n/messages";
import {
  ADMIN_REPORT_LEDGER_SOURCES,
  adminReportLedgerProcessHref,
  adminReportLedgerUiStatus,
  isAdminReportReadOnlyLedger,
} from "@/lib/admin-reports/admin-report-ledger-sources";
import {
  adminReportLedgerViewAllowed,
  mapReadOnlyLedgerRow,
  resolveAdminReportLedgers,
} from "@/lib/admin-reports/admin-reports-unified-page.server";
import { REPORT_TARGET_TYPE_LABEL_KEYS } from "@/lib/admin-reports/report-admin-i18n-keys";
import {
  SANCTION_LEDGER_SOURCES,
  mapSanctionLedgerAdEventRow,
  mapSanctionLedgerMoimRow,
  resolveSanctionLedgerSources,
} from "@/lib/admin-reports/admin-sanction-ledger-query";
import { MEMBER_DETAIL_TAB_ORDER } from "@/lib/admin-users/member-detail-control-center-ia";
import { SUPPORT_REFERENCE_TYPES, assertSupportReferenceAuthority } from "@/lib/support/support-reference-authority";
import { memberCommunityReportsReceivedOr } from "@/lib/admin-users/member-community-report-counts";
import { listSupportCasesForAdmin } from "@/lib/support/support-case-service";
import { supportAssigneeDisplayName } from "@/lib/support/support-assignee-display";

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

describe("G5 — 전체 신고 원장에 모임 신고", () => {
  it("원장 정의에 moim_reports (조회 전용 · 처리 링크 = 모임 신고 화면)", () => {
    expect(ADMIN_REPORT_LEDGER_SOURCES).toContain("moim_reports");
    expect(isAdminReportReadOnlyLedger("moim_reports")).toBe(true);
    expect(adminReportLedgerProcessHref("moim_reports" as never, { id: "r1", uiStatus: "pending" })).toBe(
      "/admin/community/moims/reports?reportId=r1"
    );
    expect(adminReportLedgerUiStatus("moim_reports" as never, "actioned")).toBe("resolved");
    expect(adminReportLedgerUiStatus("moim_reports" as never, "dismissed")).toBe("rejected");
  });

  it("moim 권한이 없으면 「제외」(permission) · 있으면 포함", () => {
    const noMoim = { role: "admin", permissions: ["reports"], isSuperAdmin: false } as never;
    const moim = { role: "admin", permissions: ["reports", "moim"], isSuperAdmin: false } as never;
    expect(adminReportLedgerViewAllowed(noMoim, "moim_reports" as never)).toBe(false);
    expect(adminReportLedgerViewAllowed(moim, "moim_reports" as never)).toBe(true);
    const r = resolveAdminReportLedgers({ domain: "", targetType: "", reason: "", target: "" }, (s) => s !== "moim_reports");
    expect(r.excluded).toContainEqual({ source: "moim_reports", reason: "permission" });
    const all = resolveAdminReportLedgers({ domain: "", targetType: "", reason: "", target: "" }, () => true);
    expect(all.included).toContain("moim_reports");
  });

  it("행 변환 — 대상 유형 moim · 회원 대상이면 대상 회원 id", () => {
    const row = mapReadOnlyLedgerRow("moim_reports" as never, {
      id: "m1",
      reporter_id: "u1",
      moim_id: "g1",
      target_type: "member",
      target_id: "u2",
      reason_code: "fraud",
      detail: "d",
      status: "received",
      handled_at: null,
      created_at: "2026-12-03T00:00:00Z",
    });
    expect(row).toMatchObject({ targetType: "moim", targetUserId: "u2", reporterId: "u1", status: "pending", ledgerReadOnly: true });
    expect(row.adminDetailHref).toBe("/admin/community/moims/reports?reportId=m1");
    expect(REPORT_TARGET_TYPE_LABEL_KEYS.moim).toBeTruthy();
  });
});

describe("G6 — 제재 원장에 모임·광고 제재 · 회원 상세 「제재」 탭", () => {
  it("원장 5종 · 권한 · 회원 조건이면 광고 제재는 「조건 제외」", () => {
    expect(SANCTION_LEDGER_SOURCES).toEqual(
      expect.arrayContaining(["report_actions", "sanctions", "user_moderation_events", "moim_sanctions", "ad_sanction_events"])
    );
    const all = resolveSanctionLedgerSources({ actionType: null }, () => true, { canViewSource: () => true });
    expect(all.included).toEqual(expect.arrayContaining(["moim_sanctions", "ad_sanction_events"]));
    const noMoim = resolveSanctionLedgerSources({ actionType: null }, () => true, { canViewSource: (s) => s !== "moim_sanctions" });
    expect(noMoim.excluded).toContainEqual({ source: "moim_sanctions", reason: "permission" });
    const user = resolveSanctionLedgerSources({ actionType: null }, () => true, { canViewSource: () => true, userTarget: true });
    expect(user.included).not.toContain("ad_sanction_events");
    expect(user.excluded).toContainEqual({ source: "ad_sanction_events", reason: "filter" });
  });

  it("모임·광고 제재 행 변환", () => {
    const nick = () => null;
    const m = mapSanctionLedgerMoimRow(
      {
        id: "s1", moim_id: "g1", target_kind: "member", target_id: "u2", level: "user_restrict", reason_code: "fraud",
        reason: "r", actor_id: "a1", created_at: "2026-12-03T00:00:00Z", ends_at: null, revoked_at: null, source_report_id: null,
      },
      nick
    );
    expect(m).toMatchObject({ source: "moim_sanctions", target_type: "user", target_id: "u2", action_type: "user_restrict" });
    expect(m.source_href).toContain("/admin/community/moims/sanctions");
    const a = mapSanctionLedgerAdEventRow(
      { id: "e1", ad_kind: "feed_member", ad_id: "ad1", reason_code: "false_ad", memo: null, admin_id: "a1", report_id: null, created_at: "2026-12-03T00:00:00Z" },
      nick
    );
    expect(a).toMatchObject({ source: "ad_sanction_events", target_type: "feed_member", target_id: "ad1", action_type: "ad_sanction_end", reason_code: "false_ad" });
    expect(a.source_href).toContain("/admin/advertising/sanctions");
  });

  it("회원 제재 API · 회원 상세 탭", () => {
    const p = "app/api/admin/users/[id]/sanctions/route.ts";
    expect(existsSync(resolve(process.cwd(), p))).toBe(true);
    const src = read(p);
    expect(src).toContain('requireAdminPermission("users")');
    expect(src).toContain("loadSanctionLedgerCursorPage");
    expect(MEMBER_DETAIL_TAB_ORDER).toContain("sanctions");
    expect(read("components/admin/users/AdminMemberControlCenter.tsx")).toContain("AdminMemberSanctionsPanel");
  });
});

describe("G7 — 이의제기 참조 종류", () => {
  it("ACCOUNT_MODERATION · MOIM_SANCTION 추가", () => {
    expect(SUPPORT_REFERENCE_TYPES).toContain("ACCOUNT_MODERATION");
    expect(SUPPORT_REFERENCE_TYPES).toContain("MOIM_SANCTION");
  });

  function fakeSb(tables: Record<string, Record<string, unknown>>) {
    return {
      from(table: string) {
        const filters: [string, unknown][] = [];
        const chain = {
          select: () => chain,
          eq: (k: string, v: unknown) => {
            filters.push([k, v]);
            return chain;
          },
          in: () => chain,
          maybeSingle: async () => {
            const row = tables[table];
            const ok = row && filters.every(([k, v]) => row[k] === v);
            return { data: ok ? row : null, error: null };
          },
        };
        return chain;
      },
    } as never;
  }

  it("계정 조치 — 본인 기록만", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const sb = fakeSb({ user_moderation_events: { id, user_id: "u1", action: "suspend" } });
    expect(await assertSupportReferenceAuthority(sb, { userId: "u1", audience: "MEMBER", referenceType: "ACCOUNT_MODERATION", referenceId: id })).toEqual({ ok: true });
    expect((await assertSupportReferenceAuthority(sb, { userId: "u9", audience: "MEMBER", referenceType: "ACCOUNT_MODERATION", referenceId: id })).ok).toBe(false);
  });

  it("모임 제재 — 회원 대상이면 본인, 모임 대상이면 모임장", async () => {
    const id = "22222222-2222-4222-8222-222222222222";
    const member = fakeSb({ moim_sanctions: { id, moim_id: "g1", target_kind: "member", target_id: "u1" } });
    expect(await assertSupportReferenceAuthority(member, { userId: "u1", audience: "MEMBER", referenceType: "MOIM_SANCTION", referenceId: id })).toEqual({ ok: true });
    expect((await assertSupportReferenceAuthority(member, { userId: "u2", audience: "MEMBER", referenceType: "MOIM_SANCTION", referenceId: id })).ok).toBe(false);
    const moim = fakeSb({
      moim_sanctions: { id, moim_id: "g1", target_kind: "moim", target_id: "g1" },
      moims: { id: "g1", host_user_id: "u3" },
    });
    expect(await assertSupportReferenceAuthority(moim, { userId: "u3", audience: "MEMBER", referenceType: "MOIM_SANCTION", referenceId: id })).toEqual({ ok: true });
    expect((await assertSupportReferenceAuthority(moim, { userId: "u1", audience: "MEMBER", referenceType: "MOIM_SANCTION", referenceId: id })).ok).toBe(false);
  });
});

describe("G8 — 「받은 신고」 집계 하나", () => {
  it("대상 조건 = 회원·글·댓글 (두 화면이 같은 함수)", () => {
    const or = memberCommunityReportsReceivedOr("u1", ["p1"], ["c1"]);
    expect(or).toContain("and(target_type.eq.user,target_id.eq.u1)");
    expect(or).toContain("and(target_type.eq.post,target_id.in.(p1))");
    expect(or).toContain("and(target_type.eq.comment,target_id.in.(c1))");
    expect(read("lib/admin-users/member-community-tab.ts")).toContain("member-community-report-counts");
    expect(read("app/api/admin/community/members/[userId]/route.ts")).toContain("member-community-report-counts");
    const panel = read("components/admin/users/AdminMemberCommunityPanel.tsx");
    expect(panel).toContain("admin_community_mdetail_tab_received");
    expect(panel).not.toContain("admin_users_cc_summary_reported_posts");
    expect(translate("ko", "admin_community_mdetail_tab_received")).toBe("받은 신고");
  });
});

describe("NS2 — 공통 고객센터 탭 숫자 = 같은 필터", () => {
  function countingSb() {
    const calls: { head: boolean }[] = [];
    const sb = {
      from() {
        const call = { head: false };
        calls.push(call);
        const chain: Record<string, unknown> = {};
        for (const op of ["eq", "in", "is", "lt", "or", "ilike", "order", "range", "not", "gte"]) chain[op] = () => chain;
        chain.select = (_c: string, o?: { head?: boolean }) => {
          call.head = o?.head === true;
          return chain;
        };
        chain.then = (res: (v: unknown) => unknown) =>
          Promise.resolve({ data: call.head ? null : [], error: null, count: 4 }).then(res);
        return chain;
      },
    };
    return { sb: sb as never, calls };
  }

  it("탭 숫자를 셀 때 지금 탭은 목록 total 로 채워 쿼리 1개를 줄인다", async () => {
    const { sb, calls } = countingSb();
    const res = await listSupportCasesForAdmin(sb, { filter: "ALL", tab: "ACTIONABLE", audience: "MEMBER", tabCounts: true });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.tabCounts?.ACTIONABLE).toBe(4);
    expect(calls.filter((c) => c.head)).toHaveLength(4);
  });

  it("공통 화면도 tabCounts=1 로 묻고 tabCounts 로 탭 숫자", () => {
    const route = read("app/api/admin/support/cases/route.ts");
    expect(route).not.toMatch(/scope !== null && sp\.get\("tabCounts"\)/);
    const page = read("components/admin/support/AdminSupportPage.tsx");
    expect(page).toContain('qs.set("tabCounts", "1")');
    expect(page).toContain("json.tabCounts");
  });
});

describe("NS7 — 고객센터 담당자 고르기", () => {
  it("담당자 후보 API(support) · 이름 표시 · 쓰기 가드", () => {
    const p = "app/api/admin/support/assignees/route.ts";
    expect(existsSync(resolve(process.cwd(), p))).toBe(true);
    expect(read(p)).toContain('requireAdminPermission("support")');
    const page = read("components/admin/support/AdminSupportPage.tsx");
    expect(page).toContain("data-admin-support-assignee-select");
    expect(page).toContain("useAdminWriteGuard");
    expect(page).not.toContain("<AdminTechId id={activeCase.assigned_admin_id} />");
  });

  it("이름 표시 — 후보 목록 이름 · 없으면 null", () => {
    const list = [{ id: "a1", name: "Kim" }];
    expect(supportAssigneeDisplayName(list, "a1")).toBe("Kim");
    expect(supportAssigneeDisplayName(list, "a2")).toBeNull();
    expect(supportAssigneeDisplayName(list, null)).toBeNull();
  });
});
