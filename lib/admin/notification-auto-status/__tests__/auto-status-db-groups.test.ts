/**
 * 자동 알림 현황 — DB 묶음 함수로 바꾼 뒤(2026-12-02 · Owner 「DB 적용 진행」)
 * ① 요청 1회 = DB 함수 1번(쪽 읽기 없음) ② 같은 데이터면 묶음 결과 = 옛 행 단위 결과.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  aggregateNotificationAutoStatus,
  aggregateNotificationAutoStatusGroups,
  groupAutoStatusRows,
} from "@/lib/admin/notification-auto-status/aggregate-notification-auto-status";
import { loadNotificationAutoStatus, toAutoStatusGroupRow } from "@/lib/admin/notification-auto-status/load-notification-auto-status.server";

const events = [
  { id: "e1", user_id: "u1", type: "chat_message", unread: false, created_at: "2026-12-01T00:00:00Z", display_payload: { kind: "direct" } },
  { id: "e2", user_id: "u1", type: "chat_message", unread: true, created_at: "2026-12-02T00:00:00Z", display_payload: { kind: "direct" } },
  { id: "e3", user_id: "u2", type: "chat_message", unread: true, created_at: "2026-12-01T05:00:00Z", display_payload: { kind: "direct" } },
  { id: "e4", user_id: "u3", type: "missed_call", unread: false, created_at: "2026-11-30T00:00:00Z", display_payload: {} },
  { id: "e5", user_id: "u3", type: "no_such_type_x", unread: true, created_at: "2026-11-30T00:00:00Z", display_payload: {} },
];
const deliveries = [
  { notification_event_id: "e1", status: "sent" },
  { notification_event_id: "e2", status: "failed" },
  { notification_event_id: "e3", status: "sent" },
  { notification_event_id: "e3", status: "sent" },
];
const adminRows = [
  { id: "a1", recipient_admin_id: "ad1", kind: "support_customer_replied", read_at: null, created_at: "2026-12-01T00:00:00Z" },
  { id: "a2", recipient_admin_id: "ad1", kind: "support_customer_replied", read_at: "2026-12-01T01:00:00Z", created_at: "2026-12-01T00:30:00Z" },
];
const adminPush = [{ notification_id: "a1", status: "sent" }, { notification_id: "a2", status: "dead" }];

/** DB 함수와 같은 묶음 — 회원 × (type + 판정 칸) */
function sqlLikeGroups() {
  const g = groupAutoStatusRows({ events, deliveries, adminRows, adminPush });
  const byKey = new Map<string, (typeof g)[number]>();
  for (const r of g) {
    const k = `${r.source}|${r.recipient_id}|${r.type}|${JSON.stringify(r.display_payload)}`;
    const cur = byKey.get(k);
    if (!cur) byKey.set(k, { ...r });
    else {
      cur.total += r.total;
      cur.read += r.read;
      cur.push_sent += r.push_sent;
      cur.push_failed += r.push_failed;
      if (r.last_at && (!cur.last_at || r.last_at > cur.last_at)) cur.last_at = r.last_at;
    }
  }
  return [...byKey.values()];
}

describe("자동 알림 현황 — DB 묶음", () => {
  it("묶인 입력의 결과 = 행 단위 결과 (받은 사람은 중복 없이)", () => {
    const fromRows = aggregateNotificationAutoStatus({ events, deliveries, adminRows, adminPush });
    const fromGroups = aggregateNotificationAutoStatusGroups({ groups: sqlLikeGroups() });
    expect(fromGroups).toEqual(fromRows);
    const direct = fromGroups.tabs.member.find((r) => r.key === "chat_direct");
    expect(direct).toMatchObject({ total: 3, recipients: 2, read: 1, push_sent: 3, push_failed: 1 });
    const admin = fromGroups.tabs.admin.find((r) => r.key === "admin_support_customer_replied");
    expect(admin).toMatchObject({ total: 2, recipients: 1, read: 1, push_sent: 1, push_failed: 1 });
    expect(fromGroups.unmatched).toEqual([{ source: "notification_events", type: "no_such_type_x", kind: null, total: 1 }]);
  });

  it("요청 1회 = DB 함수 1번, 숫자 문자열(bigint)도 숫자로", async () => {
    const rpc = vi.fn(() => ({
      range: async () => ({
        data: [
          {
            source: "member", recipient_id: "u1", type: "chat_message", p_kind: "direct", p_role: null, p_campaign: null,
            p_preview: null, p_legacy: null, m_kind: null, m_role: null, total: "2", read_count: "1", push_sent: "1",
            push_failed: "1", last_at: "2026-12-02T00:00:00Z",
          },
        ],
        error: null,
      }),
    }));
    const from = vi.fn();
    const r = await loadNotificationAutoStatus({ rpc, from } as never, { days: 30, now: Date.parse("2026-12-03T00:00:00Z") });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("admin_notification_auto_status_groups", { p_since: "2026-11-03T00:00:00.000Z" });
    expect(from).not.toHaveBeenCalled();
    expect(r.tabs.member.find((x) => x.key === "chat_direct")).toMatchObject({ total: 2, recipients: 1, read: 1 });
    expect(r.truncated).toBe(false);
  });

  it("관리자 묶음은 판정 칸 없이 관리자 항목으로만", () => {
    const g = toAutoStatusGroupRow({
      source: "admin", recipient_id: "ad1", type: "support_customer_replied", p_kind: null, p_role: null, p_campaign: null,
      p_preview: null, p_legacy: null, m_kind: null, m_role: null, total: 1, read_count: 0, push_sent: 0, push_failed: 0, last_at: null,
    });
    expect(g.display_payload).toBeNull();
    expect(g.source).toBe("admin");
  });
});
