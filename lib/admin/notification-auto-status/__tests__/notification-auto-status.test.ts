import { describe, expect, it } from "vitest";
import {
  aggregateNotificationAutoStatus,
  type AutoStatusEventRow,
} from "@/lib/admin/notification-auto-status/aggregate-notification-auto-status";
import {
  listAutoNotificationItemCounts,
  listAutoNotificationItems,
  NOTIFICATION_AUTO_EXCLUDED_ITEM_KEYS,
} from "@/lib/admin/notification-auto-status/notification-auto-status-item-list";
import { resolveAutoItemPreference } from "@/lib/admin/notification-auto-status/notification-auto-status-items";
import { getNotificationItem, NOTIFICATION_ITEMS } from "@/lib/notifications/notification-item-registry";

let seq = 0;
function ev(type: string, kind: string | null, over: Partial<AutoStatusEventRow> = {}): AutoStatusEventRow {
  seq += 1;
  return {
    id: `e${seq}`,
    user_id: "u1",
    type,
    unread: true,
    created_at: "2026-12-01T00:00:00.000Z",
    display_payload: kind ? { legacyMeta: { kind } } : {},
    ...over,
  };
}

const empty = { events: [], deliveries: [], adminRows: [], adminPush: [] };

function pref(key: string) {
  const item = getNotificationItem(key);
  if (!item) throw new Error(`no item ${key}`);
  return resolveAutoItemPreference(item);
}

describe("자동 알림 현황 — 항목 목록", () => {
  it("관리자 발송·업데이트·시험 6개를 뺀 항목 수를 표에서 센다", () => {
    const counts = listAutoNotificationItemCounts();
    const total = NOTIFICATION_ITEMS.length - NOTIFICATION_AUTO_EXCLUDED_ITEM_KEYS.size;
    expect(counts.member + counts.owner + counts.admin).toBe(total);
    for (const key of NOTIFICATION_AUTO_EXCLUDED_ITEM_KEYS) expect(getNotificationItem(key)).toBeDefined();
    expect(listAutoNotificationItems().some((i) => NOTIFICATION_AUTO_EXCLUDED_ITEM_KEYS.has(i.key))).toBe(false);
  });
});

describe("자동 알림 현황 — 묶기", () => {
  it("D-1: 같은 항목의 두 kind(광고 캐시 충전 완료 3·반려 5)는 한 줄 8건, kind 별 값은 펼침에", () => {
    const events = [
      ...Array.from({ length: 3 }, () => ev("admin_notice", "delivery_ad_business_cash_charge_completed")),
      ...Array.from({ length: 5 }, () => ev("admin_notice", "delivery_ad_business_cash_charge_rejected", { user_id: "u2" })),
    ];
    const { tabs } = aggregateNotificationAutoStatus({ ...empty, events });
    const rows = tabs.owner.filter((r) => r.key === "owner_ad_cash");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.total).toBe(8);
    expect(rows[0]!.recipients).toBe(2);
    expect(rows[0]!.kinds.map((k) => [k.code, k.total])).toEqual([
      ["delivery_ad_business_cash_charge_rejected", 5],
      ["delivery_ad_business_cash_charge_completed", 3],
    ]);
  });

  it("주문 접수 리마인더 30초·60초 → 한 줄, 받은 사장님은 중복 없이", () => {
    const events = [
      ev("order_status", "store_order_accept_reminder_30s"),
      ev("order_status", "store_order_accept_reminder_60s"),
    ];
    const { tabs } = aggregateNotificationAutoStatus({ ...empty, events });
    const row = tabs.owner.find((r) => r.key === "owner_order_reminder")!;
    expect(row.total).toBe(2);
    expect(row.recipients).toBe(1);
    expect(row.kinds).toHaveLength(2);
  });

  it("읽음 = unread=false · 푸시 = sent/failed 만 · 마지막 = 최신", () => {
    const a = ev("chat_message", null, { unread: false, created_at: "2026-12-01T01:00:00.000Z" });
    const b = ev("chat_message", null, { user_id: "u2", created_at: "2026-12-02T01:00:00.000Z" });
    const { tabs } = aggregateNotificationAutoStatus({
      ...empty,
      events: [a, b],
      deliveries: [
        { notification_event_id: a.id, status: "sent" },
        { notification_event_id: b.id, status: "sent" },
        { notification_event_id: b.id, status: "failed" },
        { notification_event_id: b.id, status: "skipped" },
        { notification_event_id: "other", status: "sent" },
      ],
    });
    const row = tabs.member.find((r) => r.key === "chat_direct")!;
    expect(row).toMatchObject({ total: 2, recipients: 2, read: 1, push_sent: 2, push_failed: 1, last_at: b.created_at });
  });

  it("관리자 발송 항목(공지 캠페인·업데이트 안내)은 어느 탭에도 세지 않는다", () => {
    const { tabs } = aggregateNotificationAutoStatus({
      ...empty,
      events: [ev("admin_notice", "app_release"), ev("notice_published", null, { display_payload: { campaignType: "notice" } })],
    });
    const all = [...tabs.member, ...tabs.owner, ...tabs.admin];
    expect(all.some((r) => NOTIFICATION_AUTO_EXCLUDED_ITEM_KEYS.has(r.key))).toBe(false);
    expect(all.reduce((s, r) => s + r.total, 0)).toBe(0);
  });

  it("관리자 알림은 admin_notifications 에서 관리자 항목으로만 — 회원 항목과 같은 type 이어도 섞지 않는다", () => {
    const { tabs, unmatched } = aggregateNotificationAutoStatus({
      ...empty,
      adminRows: [
        { id: "a1", recipient_admin_id: "x", kind: "support_customer_replied", read_at: "2026-12-01T00:00:00Z", created_at: "2026-12-01T00:00:00Z" },
        { id: "a2", recipient_admin_id: "y", kind: "support_case_assigned", read_at: null, created_at: "2026-12-01T00:00:00Z" },
      ],
      adminPush: [
        { notification_id: "a1", status: "sent" },
        { notification_id: "a2", status: "dead" },
      ],
    });
    const row = tabs.admin.find((r) => r.key === "admin_support_customer_replied")!;
    expect(row).toMatchObject({ total: 1, recipients: 1, read: 1, push_sent: 1, push_failed: 0 });
    expect(tabs.member.find((r) => r.key === "support_case_status")!.total).toBe(0);
    expect(unmatched).toEqual([{ source: "admin_notifications", type: "support_case_assigned", kind: null, total: 1 }]);
  });
});

describe("자동 알림 현황 — 0건 항목", () => {
  it("D-3: 데이터가 없어도 모든 자동 항목이 탭마다 한 줄씩 나온다", () => {
    const { tabs } = aggregateNotificationAutoStatus(empty);
    const counts = listAutoNotificationItemCounts();
    expect(tabs.member).toHaveLength(counts.member);
    expect(tabs.owner).toHaveLength(counts.owner);
    expect(tabs.admin).toHaveLength(counts.admin);
    for (const r of [...tabs.member, ...tabs.owner, ...tabs.admin]) {
      expect(r).toMatchObject({ total: 0, recipients: 0, read: 0, push_sent: 0, push_failed: 0, last_at: null, kinds: [] });
    }
  });

  it("회원 탭은 회원 설정 묶음 순서로 정렬된다(묶음 머리줄이 한 번씩)", () => {
    const { tabs } = aggregateNotificationAutoStatus(empty);
    const seen: string[] = [];
    for (const r of tabs.member) if (seen[seen.length - 1] !== r.group) seen.push(r.group!);
    expect(new Set(seen).size).toBe(seen.length);
  });
});

describe("자동 알림 현황 — 회원 설정 칸 판정 (getNotificationPreferencePolicy 결과)", () => {
  it("필수: 거래글·게시글 조치·제재, 포인트 충전 결과", () => {
    expect(pref("trade_moderation")).toEqual({ group: "trade", parts: [{ k: "key", key: "admin_notif_auto_pref_mandatory" }] });
    expect(pref("community_moderation")).toEqual({
      group: "community",
      parts: [{ k: "key", key: "admin_notif_auto_pref_mandatory" }],
    });
    expect(pref("user_point_charge_rejected").parts).toEqual([{ k: "key", key: "admin_notif_auto_pref_mandatory" }]);
  });

  it("통화: 부재중 통화 = 끄는 곳 없음(통화)", () => {
    expect(pref("call_missed")).toEqual({ group: "none", parts: [{ k: "key", key: "admin_notif_auto_pref_call" }] });
  });

  it("채팅: 1:1·그룹·친구 = 「채팅 알림」 묶음 · 채팅 알림 + 「telRING 채팅·친구」 칸, 거래 채팅 = 채팅 알림 + 거래 채팅 알림", () => {
    const community = [
      { k: "key", key: "notifications_chat" },
      { k: "key", key: "settings_notif_community_chat" },
    ];
    for (const key of ["chat_direct", "chat_group", "chat_group_invite", "friend_request", "friend_accepted"]) {
      expect(pref(key)).toEqual({ group: "chat", parts: community });
    }
    expect(pref("chat_trade")).toEqual({
      group: "trade",
      parts: [
        { k: "key", key: "notifications_chat" },
        { k: "key", key: "settings_notif_trade_chat" },
      ],
    });
  });

  it("사장님: 신규 주문 = 주문·매장 알림, 광고 캐시 = 필수, 광고 심사 = 주문·매장 알림 + 「매장·상점 알림」", () => {
    expect(pref("owner_order_new").parts).toEqual([{ k: "key", key: "store_owner_notif_push_label" }]);
    expect(pref("owner_order_reminder").parts).toEqual([{ k: "key", key: "store_owner_notif_push_label" }]);
    expect(pref("owner_ad_cash").parts).toEqual([{ k: "key", key: "admin_notif_auto_pref_mandatory" }]);
    expect(pref("owner_ad_status").parts).toEqual([
      { k: "key", key: "store_owner_notif_push_label" },
      { k: "key", key: "settings_notif_store" },
    ]);
    expect(pref("owner_ad_status").group).toBeNull();
  });

  it("관리자 업무 알림 = 끌 수 없음 · 소리만 관리자 설정", () => {
    expect(pref("admin_settlement_exception")).toEqual({ group: null, parts: [{ k: "admin_sound" }] });
  });
});
