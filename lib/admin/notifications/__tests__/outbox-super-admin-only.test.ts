/**
 * 어드민 감사 8단계 재감사 4 — 실패 재전송 대기열(outbox)에서 다시 만들 때도 「최고관리자에게만」을 지킨다.
 */
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { parseOutboxPayload } from "@/lib/admin/notifications/admin-notification-service";

describe("outbox payload — superAdminOnly", () => {
  const base = { kind: "data_backup_overdue", title: "t", dedupeKey: "k", broadcastPermission: null };
  it("superAdminOnly: true 를 그대로 옮긴다", () => {
    expect(parseOutboxPayload({ ...base, superAdminOnly: true })?.superAdminOnly).toBe(true);
  });
  it("없거나 true 가 아니면 false", () => {
    expect(parseOutboxPayload(base)?.superAdminOnly).toBe(false);
    expect(parseOutboxPayload({ ...base, superAdminOnly: "yes" })?.superAdminOnly).toBe(false);
  });
});
