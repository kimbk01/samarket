import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { resolveAppNoticeAdminStatus, applyAppNoticeStatusFilter } from "@/lib/notices/admin-app-notice-status";
import { groupAppNoticeCampaigns } from "@/lib/notices/admin-app-notice-campaigns";

const NOW = Date.parse("2026-12-02T04:00:00.000Z");
const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

describe("공지관리 상태 (플랫폼 감사 v3 §3-10)", () => {
  it("게시 중 / 예약 / 종료 / 숨김 — is_active + 게시 기간 + 보관", () => {
    expect(resolveAppNoticeAdminStatus({ is_active: true }, NOW)).toBe("live");
    expect(resolveAppNoticeAdminStatus({ is_active: true, starts_at: "2026-12-05T00:00:00Z" }, NOW)).toBe("scheduled");
    expect(resolveAppNoticeAdminStatus({ is_active: true, ends_at: "2026-12-01T00:00:00Z" }, NOW)).toBe("ended");
    expect(resolveAppNoticeAdminStatus({ is_active: false }, NOW)).toBe("hidden");
    expect(resolveAppNoticeAdminStatus({ is_active: true, archived_at: "2026-12-01T00:00:00Z" }, NOW)).toBe("hidden");
  });

  it("서버 상태 거름 — 게시 중은 활성·보관 아님·시작 ≤ 지금·끝 ≥ 지금", () => {
    const calls: Array<[string, unknown[]]> = [];
    const q = new Proxy(
      {},
      {
        get: (_t, prop: string) =>
          (...args: unknown[]) => {
            calls.push([prop, args]);
            return q;
          },
      }
    ) as never;
    applyAppNoticeStatusFilter(q, "live", "2026-12-02T04:00:00.000Z");
    expect(calls).toEqual([
      ["eq", ["is_active", true]],
      ["is", ["archived_at", null]],
      ["or", ["starts_at.is.null,starts_at.lte.2026-12-02T04:00:00.000Z"]],
      ["or", ["ends_at.is.null,ends_at.gte.2026-12-02T04:00:00.000Z"]],
    ]);
  });
});

describe("공지 ↔ 알림 캠페인 묶기", () => {
  it("공지별 최신 1건 + 개수, appNoticeId·content_id 둘 다 인정, 다른 공지는 무시", () => {
    const g = groupAppNoticeCampaigns(
      [
        { id: "c3", status: "draft", created_at: "2026-12-02T03:00:00Z", target_payload: { appNoticeId: "n1" } },
        { id: "c2", status: "sent", sent_at: "2026-12-01T01:00:00Z", target_payload: { content_id: "n1" } },
        { id: "c1", status: "sent", target_payload: { appNoticeId: "zz" } },
      ],
      ["n1"],
      true
    );
    expect(Object.keys(g)).toEqual(["n1"]);
    expect(g.n1.latest.id).toBe("c3");
    expect(g.n1.count).toBe(2);
    expect(g.n1.items?.map((x) => x.id)).toEqual(["c3", "c2"]);
  });

  it("목록·상세는 최근 20건 캠페인 목록 대신 공지 id 로 묶은 서버 API 를 쓴다", () => {
    for (const f of ["components/admin/app/AdminAppNoticesPage.tsx", "components/admin/app/AdminAppNoticeDetailPage.tsx"]) {
      const src = read(f);
      expect(src).toContain("/api/admin/app-notices/campaign-status");
      expect(src).not.toContain("/api/admin/notification-campaigns?audience=");
    }
  });

  it("회원 공지 쓰기·수정 = settings 키, 사장님 공지 = business 키 유지", () => {
    expect(read("app/api/admin/app-notices/route.ts")).toMatch(/\} else \{[\s\S]{0,200}requireAdminPermission\("settings"\)/);
    expect(read("app/api/admin/app-notices/[id]/route.ts")).toMatch(/\} else \{[\s\S]{0,200}requireAdminPermission\("settings"\)/);
  });
});
