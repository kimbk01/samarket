/**
 * 정보 공유 3단계 재감사 정정 — 단위 시험 (실패 재현).
 * 4: 콘텐츠 조치로 닫은 신고마다 신고함 처리와 같은 감사 기록 · 2: 수정 이력 사진 요약 · 사진 정리가 이력 images 칸도 참조로 봄.
 */
import "@/lib/i18n/admin-catalog";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeCommunitySupabase, type FakeCall, type FakeResult } from "./fake-community-supabase";

vi.mock("server-only", () => ({}));
const audit = vi.fn(async (..._a: unknown[]) => ({ ok: true as const }));
const notifyProcessed = vi.fn(async (..._a: unknown[]) => undefined);
vi.mock("@/lib/admin/community-admin/community-admin-audit", () => ({
  appendCommunityAdminAudit: (...a: unknown[]) => audit(...a),
}));
vi.mock("@/lib/notifications/notify-community-moderation", () => ({
  notifyCommunityReportProcessed: (...a: unknown[]) => notifyProcessed(...a),
}));

let handler: (c: FakeCall) => FakeResult = () => ({ data: null, error: null });
const fake = createFakeCommunitySupabase((c) => handler(c));

import { resolveOpenReportsForTargets } from "@/lib/admin/community-admin/resolve-target-reports.server";
import { revisionPhotoSummary } from "@/components/admin/community/posts/CommunityPostRevisionsTab";
import { loadRevisionImageRows } from "@/lib/community/community-post-image-gc.server";

beforeEach(() => {
  vi.clearAllMocks();
  fake.calls.length = 0;
  handler = () => ({ data: null, error: null });
});

describe("재감사 4 — 콘텐츠 조치로 닫은 신고마다 감사 기록 (신고함 처리와 같은 이름)", () => {
  it("열린 신고 2건 닫힘 → community_report.decision 감사 2건 · via content_moderation · 대상", async () => {
    handler = (c) => {
      if (c.table === "community_reports" && c.op === "select") {
        return { data: [{ id: "r1", status: "open" }, { id: "r2", status: "reviewing" }], error: null };
      }
      if (c.table === "community_reports" && c.op === "update") {
        return { data: [{ id: "r1", user_id: "u1", target_id: "p1" }, { id: "r2", user_id: null, target_id: "p1" }], error: null };
      }
      return { data: null, error: null };
    };
    const req = new Request("https://x.test/a");
    const out = await resolveOpenReportsForTargets(fake.sb as never, req, {
      targetType: "post",
      targetIds: ["p1"],
      action: "hide",
      actorId: "admin-1",
      reason: "광고",
    });
    expect(out).toEqual({ closedIds: ["r1", "r2"], warning: false });
    expect(audit).toHaveBeenCalledTimes(2);
    expect(audit.mock.calls[0]![1]).toBe(req);
    expect(audit.mock.calls[0]![2]).toMatchObject({
      actorId: "admin-1",
      targetType: "community_report",
      targetId: "r1",
      action: "community_report.decision",
      reason: "광고",
      before: { status: "open", target_type: "post", target_id: "p1" },
      after: { status: "resolved", via: "content_moderation", target_type: "post", target_id: "p1", target_action: "hide" },
    });
    expect((audit.mock.calls[1]![2] as { before: { status: string } }).before.status).toBe("reviewing");
    // 신고자 알림은 신고자가 있는 신고만
    expect(notifyProcessed).toHaveBeenCalledTimes(1);
    // 닫기는 열린 상태 조건부
    const upd = fake.calls.find((c) => c.op === "update")!;
    expect(upd.filters).toContainEqual(["in", "status", ["open", "reviewing"]]);
  });

  it("감사 기록 실패 → warning (조치는 그대로)", async () => {
    audit.mockResolvedValueOnce({ ok: false, error: "x" } as never);
    handler = (c) =>
      c.op === "select"
        ? { data: [{ id: "r1", status: "open" }], error: null }
        : c.op === "update"
          ? { data: [{ id: "r1", user_id: null, target_id: "c1" }], error: null }
          : { data: null, error: null };
    const out = await resolveOpenReportsForTargets(fake.sb as never, null, {
      targetType: "comment",
      targetIds: ["c1"],
      action: "delete",
      actorId: "admin-1",
      reason: "",
    });
    expect(out).toEqual({ closedIds: ["r1"], warning: true });
  });

  it("열린 신고가 없으면 UPDATE·감사 없음", async () => {
    handler = (c) => (c.op === "select" ? { data: [], error: null } : { data: null, error: null });
    const out = await resolveOpenReportsForTargets(fake.sb as never, null, {
      targetType: "post",
      targetIds: ["p1"],
      action: "hide",
      actorId: "a",
      reason: "r",
    });
    expect(out.closedIds).toEqual([]);
    expect(fake.calls.some((c) => c.op === "update")).toBe(false);
    expect(audit).not.toHaveBeenCalled();
  });
});

describe("재감사 2 — 수정 이력 사진 요약", () => {
  const t = (k: string, p?: Record<string, string | number>) => `${k}${p ? JSON.stringify(p) : ""}`;
  it("같으면 같은 문장(변경 없음)", () => {
    const r = revisionPhotoSummary(["a", "b"], ["a", "b"], t as never);
    expect(r.before).toBe(r.after);
  });
  it("순서만 바뀜 → 순서 변경", () => {
    const r = revisionPhotoSummary(["a", "b"], ["b", "a"], t as never);
    expect(r.after).toContain("admin_info_share_rev_photos_reordered");
    expect(r.before).not.toBe(r.after);
  });
  it("같은 장수라도 다른 사진이면 추가·삭제 수", () => {
    const r = revisionPhotoSummary(["a", "b"], ["a", "c"], t as never);
    expect(r.after).toContain('"added":1');
    expect(r.after).toContain('"removed":1');
  });
});

describe("재감사 2 — 사진 정리가 수정 이력 images 칸도 참조로 본다", () => {
  it("images 칸을 함께 읽는다", async () => {
    handler = () => ({ data: [{ post_id: "p1", images: ["u1"] }], error: null });
    const r = await loadRevisionImageRows(fake.sb as never, ["p1"]);
    expect(r.data).toEqual([{ post_id: "p1", images: ["u1"] }]);
    expect(fake.calls[0]!.selectCols).toContain("images");
  });
  it("칸이 없으면(마이그레이션 전) 본문·블록만 다시 읽는다", async () => {
    let n = 0;
    handler = () => {
      n += 1;
      return n === 1 ? { data: null, error: { code: "42703", message: "column community_post_revisions.images does not exist" } } : { data: [{ post_id: "p1" }], error: null };
    };
    const r = await loadRevisionImageRows(fake.sb as never, ["p1"]);
    expect(r.error).toBeNull();
    expect(fake.calls[1]!.selectCols).not.toContain("images");
  });
});

describe("재감사 9 — 같은 동네를 다시 고르면 바뀐 것이 아니다", () => {
  it("저장된 이름과 같으면 false · 다르면 true · 안 골랐으면 false", async () => {
    const { isCommunityPostLocationPickChanged } = await import("@/components/admin/community/posts/CommunityPostLocationField");
    const { resolvePublicCityName } = await import("@/lib/addresses/address-display-levels");
    const lgu = "0722170000";
    const name = resolvePublicCityName({ cityLguId: lgu, cityText: null }) ?? "Cebu City";
    expect(isCommunityPostLocationPickChanged({ lguId: lgu, name }, name)).toBe(false);
    expect(isCommunityPostLocationPickChanged({ lguId: lgu, name }, "Manila")).toBe(true);
    expect(isCommunityPostLocationPickChanged(null, "Manila")).toBe(false);
  });
});
