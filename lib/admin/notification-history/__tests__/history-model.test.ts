/**
 * 알림 › 발송 내역 규칙 (감사 2026-12-02 페이지 5 · C-1~C-3 · 5-1).
 * 실패 재현: 옛 화면은 ① 이벤트 1건을 「푸시만」「알림함만」 두 줄로 ② 알림 보내기에서 이벤트를 연결만 한 알림도 「이벤트」로
 * ③ 업데이트 안내 푸시를 「없음」 고정으로 ④ 버전 번호 없는 iOS 기록을 아무 표시 없이 한 줄로 보여 줬다.
 */
import "@/lib/i18n/admin-catalog";
import { describe, expect, it } from "vitest";
import {
  appReleaseGroupNote,
  appReleaseTitle,
  buildCampaignHistoryHeads,
  campaignHistorySource,
  eventHistoryChannels,
  groupAppReleaseNotices,
  groupOwnerNoticeAudits,
  historyCounts,
  pageHistoryHeads,
  parseHistoryQuery,
  type AppReleaseNoticeLite,
  type HistoryCampaignHead,
} from "@/lib/admin/notification-history/history-model";
import { historyStatsFromDeliveries } from "@/lib/admin/notification-history/history-stats";

const camp = (p: Partial<HistoryCampaignHead> & { id: string }): HistoryCampaignHead => ({
  title: `t-${p.id}`,
  body: null,
  target_type: "all",
  channel: "in_app_and_push",
  send_mode: "immediate",
  is_qa: false,
  sent_at: "2026-12-01T10:00:00Z",
  create_request_id: null,
  target_payload: {},
  ...p,
});

describe("출처 판정", () => {
  it("시험 샌드박스·QA 캠페인은 넣지 않는다", () => {
    expect(campaignHistorySource(camp({ id: "a", is_qa: true }))).toBeNull();
    expect(campaignHistorySource(camp({ id: "b", target_payload: { test_sandbox: true } }))).toBeNull();
  });

  it("이벤트 노출 설정이 만든 캠페인(create_request_id 접두)만 이벤트", () => {
    expect(campaignHistorySource(camp({ id: "c", create_request_id: "event-dist-push:ev1" }))).toEqual({
      source: "event",
      eventId: "ev1",
      channel: "push",
    });
    expect(campaignHistorySource(camp({ id: "d", create_request_id: "event-dist-bell:ev1" }))).toEqual({
      source: "event",
      eventId: "ev1",
      channel: "bell",
    });
  });

  it("알림 보내기에서 이벤트를 연결만 한 알림은 직접 보냄 (platform_event_id 만으로 이벤트로 보지 않는다)", () => {
    expect(campaignHistorySource(camp({ id: "e", target_payload: { platform_event_id: "ev1" } }))).toEqual({ source: "direct" });
  });
});

describe("이벤트 2건 합치기 (감사 5-1)", () => {
  it("한 이벤트의 푸시만·알림함만 캠페인은 한 줄, 첫 발송은 먼저 보낸 시각", () => {
    const heads = buildCampaignHistoryHeads([
      camp({ id: "p", create_request_id: "event-dist-push:ev1", channel: "push_only", sent_at: "2026-12-01T12:00:00Z" }),
      camp({ id: "b", create_request_id: "event-dist-bell:ev1", channel: "in_app_only", sent_at: "2026-12-01T11:00:00Z" }),
      camp({ id: "x", create_request_id: "event-dist-push:ev2", sent_at: "2026-12-01T09:00:00Z" }),
      camp({ id: "d" }),
    ]);
    const events = heads.filter((h) => h.source === "event");
    expect(events).toHaveLength(2);
    const ev1 = events.find((h) => h.source === "event" && h.event_id === "ev1");
    expect(ev1 && ev1.source === "event" ? ev1.campaigns.map((c) => c.id) : null).toEqual(["b", "p"]);
    expect(ev1?.sort_at).toBe("2026-12-01T11:00:00Z");
    expect(ev1 && ev1.source === "event" ? eventHistoryChannels(ev1.campaigns) : null).toEqual(["push", "bell"]);
    expect(historyCounts(heads)).toMatchObject({ direct: 1, event: 2 });
  });

  it("아직 안 보낸(sent_at 없음) 캠페인은 줄을 만들지 않는다", () => {
    const heads = buildCampaignHistoryHeads([
      camp({ id: "p", create_request_id: "event-dist-push:ev1", sent_at: null }),
      camp({ id: "d", sent_at: null }),
    ]);
    expect(heads).toHaveLength(0);
  });

  it("두 캠페인의 발송 기록을 회원으로 합쳐 센다 (같은 회원 2번 세지 않음)", () => {
    const st = historyStatsFromDeliveries([
      { user_id: "u1", channel: "push", status: "sent" },
      { user_id: "u1", channel: "in_app", status: "opened" },
      { user_id: "u2", channel: "in_app", status: "sent" },
      { user_id: "u3", channel: "push", status: "skipped", skip_reason: "marketing_not_opted_in" },
    ]);
    expect(st).toEqual({ received: 2, read: 1, push_ok: 1 });
  });
});

const notice = (p: Partial<AppReleaseNoticeLite>): AppReleaseNoticeLite => ({
  created_at: "2026-11-17T00:00:00Z",
  read_at: null,
  platform: "ios",
  version: "1.2.3",
  version_code: null,
  delivery_statuses: [],
  ...p,
});

describe("앱 업데이트 묶음 (C-1~C-3)", () => {
  it("번호 없는 iOS 안내는 버전 이름마다 한 줄 + 출시 기록은 이름으로 맞춤 (2단계 — 예전엔 전부 한 줄로 합쳐짐)", () => {
    const groups = groupAppReleaseNotices(
      [
        notice({ created_at: "2026-11-17T00:00:00Z", version: "1.2.3" }),
        notice({ created_at: "2026-11-25T00:00:00Z", version: "1.3.0", read_at: "2026-11-25T01:00:00Z" }),
        notice({ created_at: "2026-11-26T00:00:00Z", version: "1.3.0", delivery_statuses: ["sent"] }),
        notice({ created_at: "2026-12-01T00:00:00Z", version: "1.3.1" }),
      ],
      [{ platform: "ios", version_name: "1.3.0", version_code: null, released_at: "2026-11-24T00:00:00Z", source: "itunes_lookup" }]
    );
    expect(groups).toHaveLength(3);
    const by = new Map(groups.map((g) => [g.version_name, g]));
    const g130 = by.get("1.3.0")!;
    expect(g130).toMatchObject({ notified: 2, read: 1, push_ok: 1, has_release_record: true, released_at: "2026-11-24T00:00:00Z" });
    expect(appReleaseGroupNote(g130)).toBeNull();
    expect(appReleaseTitle(g130)).toBe("DIBAY 1.3.0 · iOS");
    expect(appReleaseGroupNote(by.get("1.3.1")!)).toBe("no_release_record");
  });

  it("버전 번호·이름이 둘 다 없는 옛 기록만 한 줄 + 「옛 기록」 표시", () => {
    const groups = groupAppReleaseNotices(
      [notice({ version: null, created_at: "2026-11-01T00:00:00Z" }), notice({ version: "", created_at: "2026-11-02T00:00:00Z" })],
      []
    );
    expect(groups).toHaveLength(1);
    expect(appReleaseGroupNote(groups[0])).toBe("legacy_no_version");
    expect(groups[0].notified).toBe(2);
  });

  it("출시 기록에 없는 Android 번호는 「출시 기록 없음」, 있는 번호는 표시 없음", () => {
    const groups = groupAppReleaseNotices(
      [
        notice({ platform: "android", version: "1.3.0", version_code: "100" }),
        notice({ platform: "android", version: "1.2.5", version_code: "24" }),
      ],
      [{ platform: "android", version_name: "1.2.5", version_code: 24, released_at: "2026-11-01T00:00:00Z", source: "play_api" }]
    );
    const by = new Map(groups.map((g) => [g.version_code, g]));
    expect(appReleaseGroupNote(by.get(100)!)).toBe("no_release_record");
    expect(appReleaseGroupNote(by.get(24)!)).toBeNull();
    expect(by.get(24)!.released_at).toBe("2026-11-01T00:00:00Z");
    expect(appReleaseTitle(by.get(100)!)).toBe("DIBAY 1.3.0 (100) · Android");
  });

  it("푸시 도착은 고정 「없음」이 아니라 status='sent' 발송 기록이 있는 회원 수", () => {
    const [g] = groupAppReleaseNotices(
      [
        notice({ platform: "android", version_code: "95", delivery_statuses: ["sent", "failed"] }),
        notice({ platform: "android", version_code: "95", delivery_statuses: ["failed"] }),
        notice({ platform: "android", version_code: "95", delivery_statuses: [] }),
      ],
      []
    );
    expect(g.push_ok).toBe(1);
  });

  it("안내가 없는 출시 기록은 보낸 알림이 아니라 줄을 만들지 않는다", () => {
    expect(groupAppReleaseNotices([], [{ platform: "android", version_name: "1.2.5", version_code: 24 }])).toHaveLength(0);
  });
});

describe("매장 공지 · 합치기 · 페이지", () => {
  it("공지별 한 줄 — 첫 발송은 첫 기록, 숫자는 마지막 발송(매장 공지 화면과 같은 기준)", () => {
    const [n] = groupOwnerNoticeAudits([
      { target_id: "n1", created_at: "2026-12-02T02:00:00Z", after_json: { recipients: 5, sent: 1, failed: 0, audience: "store_owners" } },
      { target_id: "n1", created_at: "2026-12-01T02:00:00Z", after_json: { recipients: 4, sent: 4, failed: 0, audience: "store_owners" } },
      { target_id: "n2", created_at: "2026-12-01T03:00:00Z", after_json: { recipients: "x" } },
    ]);
    expect(n).toMatchObject({ notice_id: "n1", first_at: "2026-12-01T02:00:00Z", recipients: 5, sent: 1 });
  });

  it("전체 탭은 첫 발송 내림차순, 출처 탭은 그 출처만, 쪽 자르기", () => {
    const rows = [
      { source: "direct" as const, key: "a", sort_at: "2026-12-01T01:00:00Z" },
      { source: "app_release" as const, key: "b", sort_at: "2026-12-02T01:00:00Z" },
      { source: "direct" as const, key: "c", sort_at: "2026-12-03T01:00:00Z" },
    ];
    expect(pageHistoryHeads(rows, { source: "all", page: 1, pageSize: 2 }).items.map((r) => r.key)).toEqual(["c", "b"]);
    expect(pageHistoryHeads(rows, { source: "all", page: 2, pageSize: 2 }).items.map((r) => r.key)).toEqual(["a"]);
    const direct = pageHistoryHeads(rows, { source: "direct", page: 1, pageSize: 20 });
    expect(direct.total).toBe(2);
    expect(direct.items.map((r) => r.key)).toEqual(["c", "a"]);
  });

  it("주소 source 값이 틀리면 전체, 쪽 크기는 100 상한", () => {
    expect(parseHistoryQuery(new URLSearchParams("source=nope&page=0&pageSize=500"))).toEqual({
      source: "all",
      page: 1,
      pageSize: 100,
    });
    expect(parseHistoryQuery(new URLSearchParams("source=app_release&page=3")).source).toBe("app_release");
  });
});

describe("매장 공지 — 실제 알림 행 숫자 (2단계)", () => {
  it("받은 회원은 알림 행의 사장님 수(중복 없이) · 읽음 · 푸시 도착, 감사 기록 없는 공지도 줄을 만든다", async () => {
    const { mergeOwnerNoticeDeliveries } = await import("@/lib/admin/notification-history/history-model");
    const heads = [
      { notice_id: "n1", first_at: "2026-12-01T00:00:00Z", last_at: "2026-12-01T00:00:00Z", recipients: 3, sent: 3, failed: 0, audience: "store_owners", delivered: null, audit_missing: false },
    ];
    const ev = (p: Partial<{ notice_id: string; user_id: string; created_at: string; read_at: string | null; delivery_statuses: string[] }>) => ({
      notice_id: "n1", user_id: "o1", created_at: "2026-12-01T00:00:01Z", read_at: null, delivery_statuses: [] as string[], ...p,
    });
    const out = mergeOwnerNoticeDeliveries(heads, [
      ev({ user_id: "o1", read_at: "2026-12-01T01:00:00Z", delivery_statuses: ["sent"] }),
      ev({ user_id: "o2", delivery_statuses: ["failed"] }),
      ev({ user_id: "o2", created_at: "2026-12-01T00:00:05Z" }),
      ev({ notice_id: "n2", user_id: "o3", created_at: "2026-12-02T00:00:00Z", delivery_statuses: ["sent"] }),
    ]);
    const n1 = out.find((h) => h.notice_id === "n1")!;
    expect(n1.delivered).toEqual({ received: 2, read: 1, push_ok: 1 });
    expect(n1.audit_missing).toBe(false);
    const n2 = out.find((h) => h.notice_id === "n2")!;
    expect(n2).toMatchObject({ audit_missing: true, recipients: 1, delivered: { received: 1, read: 0, push_ok: 1 }, first_at: "2026-12-02T00:00:00Z" });
  });
});
