/**
 * 푸시·알림 발송 시안 v3 (Owner 구현 승인 2026-11-02) — 목록·받은 사람 창이 같은 회원 단위 계산을 쓴다.
 * 운영 실측(2026-11-02): 「테스트입니다」 128명 = 성공 22 · 실패 6 · 없음 100 · 열람 3.
 */
import "@/lib/i18n/admin-catalog"; // 어드민 문구 등록 — 이 시험은 어드민 문구를 검사한다 (전역 준비 파일에서 옮김, C3 2026-11-11)
import { describe, expect, it } from "vitest";
import {
  applyKindFilter,
  memberOutcomes,
  memberStatsFromOutcomes,
} from "@/lib/admin/notification-campaigns/campaign-list-service";
import { parseCampaignListQuery } from "@/lib/admin/notification-campaigns/campaign-status-machine";
import { campaignSkipReasonLabel, pushFailureLabel } from "@/lib/admin/notification-campaigns/campaign-recipient-labels";
import {
  campaignListKindOf,
  campaignResultBadge,
  matchesCampaignResultFilter,
  pickCampaignMetaKeys,
} from "@/lib/admin/notification-campaigns/campaign-list-kind";

const d = (user_id: string, channel: string, status: string) => ({ occurrence_id: "o1", user_id, channel, status });

describe("회원 단위 결과", () => {
  it("한 회원 = 한 결과: 성공 > 실패 > 없음 · 열람은 opened 1건 이상", () => {
    const rows = [
      d("a", "in_app", "sent"), d("a", "push", "sent"), d("a", "push", "failed"),
      d("b", "in_app", "sent"), d("b", "push", "failed"), d("b", "push", "failed"),
      d("c", "in_app", "sent"), d("c", "push", "skipped"),
      d("e", "in_app", "opened"), d("e", "push", "opened"),
      d("f", "in_app", "skipped"),
    ];
    const s = memberStatsFromOutcomes(memberOutcomes(rows));
    expect(s).toEqual({ target: 5, inbox: 4, push_ok: 2, push_fail: 1, push_none: 2, push_optout: 0, push_setting_off: 0, push_quiet: 0, opened: 1, reached_unopened: 3 });
  });

  it("혜택·이벤트 푸시 미동의 = 「푸시 미동의」 칸 (예전 알림함 줄 기록 포함 · 2026-11-03)", () => {
    const rows = [
      { occurrence_id: "o1", user_id: "a", channel: "in_app", status: "sent" },
      { occurrence_id: "o1", user_id: "a", channel: "push", status: "skipped", skip_reason: "marketing_not_opted_in" },
      { occurrence_id: "o1", user_id: "b", channel: "in_app", status: "skipped", skip_reason: "marketing_not_opted_in" },
      { occurrence_id: "o1", user_id: "c", channel: "in_app", status: "sent" },
      { occurrence_id: "o1", user_id: "c", channel: "push", status: "skipped", skip_reason: "token_missing" },
    ];
    const s = memberStatsFromOutcomes(memberOutcomes(rows));
    expect(s).toEqual({ target: 3, inbox: 2, push_ok: 0, push_fail: 0, push_none: 1, push_optout: 2, push_setting_off: 0, push_quiet: 0, opened: 0, reached_unopened: 2 });
  });

  it("빈 회차 = 0", () => {
    expect(memberStatsFromOutcomes(memberOutcomes([]))).toEqual({ target: 0, inbox: 0, push_ok: 0, push_fail: 0, push_none: 0, push_optout: 0, push_setting_off: 0, push_quiet: 0, opened: 0, reached_unopened: 0 });
  });

  it("회원이 끈 설정 = 「설정 꺼짐」 칸 · 방해금지 = 「방해금지」 칸 (재감사 A-3 · 최종 감사 M-1)", () => {
    const rows = [
      { occurrence_id: "o1", user_id: "a", channel: "push", status: "skipped", skip_reason: "notice_disabled" },
      { occurrence_id: "o1", user_id: "b", channel: "push", status: "skipped", skip_reason: "quiet_hours" },
      { occurrence_id: "o1", user_id: "c", channel: "push", status: "skipped", skip_reason: "token_missing" },
    ];
    const s = memberStatsFromOutcomes(memberOutcomes(rows));
    expect(s.push_setting_off).toBe(1);
    expect(s.push_quiet).toBe(1);
    expect(s.push_none).toBe(1);
  });
});

describe("분류 탭 (알림 감사 2026-12-02 1단계 — 회원 설정·게시판과 같은 4개)", () => {
  it("URL type 은 공지사항·시스템 안내·업데이트 내역·혜택·이벤트, 옛 event·marketing 주소는 혜택·이벤트", () => {
    for (const t of ["notice", "system", "update", "benefit"]) {
      expect(parseCampaignListQuery(new URLSearchParams({ type: t })).type).toBe(t);
    }
    expect(parseCampaignListQuery(new URLSearchParams({ type: "event" })).type).toBe("benefit");
    expect(parseCampaignListQuery(new URLSearchParams({ type: "marketing" })).type).toBe("benefit");
    expect(parseCampaignListQuery(new URLSearchParams({ type: "x" })).type).toBeNull();
  });

  it("거르기 = 화면 분류와 같은 규칙 (혜택·이벤트 = 마케팅 유형 전부, 업데이트 내역 = 시스템 중 업데이트)", () => {
    const calls: string[] = [];
    const b: Record<string, (...a: unknown[]) => unknown> = {};
    for (const k of ["eq", "not", "is", "or"]) b[k] = (...a: unknown[]) => (calls.push(`${k}:${a.map(String).join(",")}`), b);
    applyKindFilter(b as never, "benefit");
    expect(calls).toEqual(["eq:type,marketing"]);
    calls.length = 0;
    applyKindFilter(b as never, "update");
    expect(calls).toEqual([
      "eq:type,system",
      "or:target_payload->>notice_category.eq.update,and(target_payload->>notice_category.is.null,target_payload->>content_type.eq.update)",
    ]);
    calls.length = 0;
    applyKindFilter(b as never, "system");
    expect(calls).toEqual([
      "eq:type,system",
      "or:target_payload->>notice_category.eq.system,and(target_payload->>notice_category.is.null,or(target_payload->>content_type.is.null,target_payload->>content_type.neq.update))",
    ]);
    calls.length = 0;
    applyKindFilter(b as never, "notice");
    expect(calls).toEqual(["eq:type,notice"]);
    // 화면 분류(campaignListKindOf)도 같은 규칙 — 옛 이벤트·마케팅 분류는 혜택·이벤트
    expect(campaignListKindOf({ type: "marketing", target_payload: { notice_category: "event" } })).toBe("benefit");
    expect(campaignListKindOf({ type: "marketing", target_payload: { notice_category: "marketing", platform_event_id: "e1" } })).toBe("benefit");
    expect(campaignListKindOf({ type: "marketing", target_payload: {} })).toBe("benefit");
    expect(campaignListKindOf({ type: "system", target_payload: { content_type: "update" } })).toBe("update");
    expect(campaignListKindOf({ type: "system", target_payload: { notice_category: "update", content_type: "update" } })).toBe("update");
    expect(campaignListKindOf({ type: "system", target_payload: { notice_category: "system", content_type: "update" } })).toBe("system");
    expect(campaignListKindOf({ type: "system", target_payload: {} })).toBe("system");
    expect(campaignListKindOf({ type: "notice", target_payload: { notice_category: "benefit" } })).toBe("notice");
  });

  it("분류·다시 보낸 원본은 저장 때 남긴다 — 옛 분류는 지금 이름으로, 유형과 맞지 않는 분류는 거부", () => {
    expect(pickCampaignMetaKeys({ notice_category: "event", resend_of: "88db384a-86df-41ba-9b91-69de4f84e82d" }, "marketing")).toEqual({
      ok: true,
      meta: { notice_category: "benefit", resend_of: "88db384a-86df-41ba-9b91-69de4f84e82d" },
    });
    expect(pickCampaignMetaKeys({ notice_category: "update" }, "system")).toEqual({ ok: true, meta: { notice_category: "update" } });
    expect(pickCampaignMetaKeys({ notice_category: "benefit" }, "notice")).toEqual({ ok: false, error: "invalid_notice_category" });
    expect(pickCampaignMetaKeys({ notice_category: "update" }, "notice")).toEqual({ ok: false, error: "invalid_notice_category" });
    expect(pickCampaignMetaKeys({ resend_of: "not-a-uuid" }, "notice")).toEqual({ ok: true, meta: {} });
  });

  it("결과 칸 — 보내는 중·반복 중·실패 있음·일부 못 받음·전부 도착 (「푸시 없음 있음」 폐지)", () => {
    const stats = (push_fail: number, push_none: number) => ({ push_fail, push_none });
    expect(campaignResultBadge({ status: "sending", stats: null })).toBe("pending");
    expect(campaignResultBadge({ status: "active", sendMode: "recurring", stats: null })).toBe("repeating");
    expect(campaignResultBadge({ status: "sent", stats: stats(1, 5) })).toBe("fail");
    expect(campaignResultBadge({ status: "partially_failed", stats: stats(0, 5) })).toBe("partial");
    // 동의 없음으로 알림함 건너뜀(알림함 전용) = 실패가 아니라 「일부 못 받음」 (감사 1-5)
    expect(campaignResultBadge({ status: "sent", channel: "in_app_only", stats: { push_fail: 0, push_none: 3, target: 3, inbox: 1 } })).toBe("partial");
    expect(campaignResultBadge({ status: "sent", channel: "in_app_only", stats: { push_fail: 0, push_none: 3, target: 3, inbox: 3 } })).toBe("ok");
    expect(campaignResultBadge({ status: "sent", stats: { push_fail: 0, push_none: 0, target: 0, inbox: 0 } })).toBe("empty");
    expect(campaignResultBadge({ status: "sent", stats: stats(0, 0) })).toBe("ok");
    expect(campaignResultBadge({ status: "draft", stats: null })).toBe("status");
    // 거르기 = 배지 판정 그대로 (재감사 2026-12-02: 「실패 없음」에 일부 못 받음이 섞이던 것)
    expect(matchesCampaignResultFilter("fail", { status: "sent", stats: stats(2, 0) })).toBe(true);
    expect(matchesCampaignResultFilter("ok", { status: "sent", stats: stats(0, 9) })).toBe(false);
    expect(matchesCampaignResultFilter("partial", { status: "sent", stats: stats(0, 9) })).toBe(true);
    expect(matchesCampaignResultFilter("ok", { status: "sent", stats: stats(0, 0) })).toBe(true);
    expect(matchesCampaignResultFilter("ok", { status: "sent", stats: null })).toBe(false);
  });
});

describe("사유 문구", () => {
  it("운영에 있는 생략 사유·실패 응답을 사람이 읽는 말로", () => {
    expect(campaignSkipReasonLabel("token_missing", true)).toBe("등록된 기기 없음");
    expect(campaignSkipReasonLabel("foreground_no_os_push", true)).toContain("앱 사용 중");
    expect(campaignSkipReasonLabel("voip_reserved_for_call_push", true)).toContain("통화 전용");
    expect(pushFailureLabel({ code: "NOT_FOUND", error: "NotRegistered", provider: "fcm" }, true)).toContain("NotRegistered");
    expect(pushFailureLabel(null, true)).toBe("발송 실패");
  });
});
