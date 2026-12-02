/**
 * 채팅 이용 제한 — 글 메시지 전송 RPC 에도 같은 검사 (2026-12-02 실기 FAIL: 제한 중 글 메시지가 저장됨).
 * 글 메시지는 `community_messenger_send_text_message` RPC 로 바로 저장되어 앱 서버 공통 검사를 거치지 않으므로,
 * RPC 정의가 같은 조건(chat_ban·platform·미해제·기간 안·배달 주문 방 제외)으로 `chat_restricted` 를 돌려줘야 한다.
 * (구조 확인 — 실제 거절은 운영 DB 시험·실기로 확인)
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MESSENGER_SEND_BUSINESS_ERROR_CODES, resolveMessengerSendRpcPayloadError } from "@/lib/community-messenger/server/messenger-send-unavailable";

const MIG_DIR = join(process.cwd(), "supabase/migrations");

function latestSendTextRpcMigration(): { name: string; sql: string } {
  const files = readdirSync(MIG_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  let found: { name: string; sql: string } | null = null;
  for (const f of files) {
    const sql = readFileSync(join(MIG_DIR, f), "utf8");
    if (/CREATE OR REPLACE FUNCTION public\.community_messenger_send_text_message\s*\(/i.test(sql)) found = { name: f, sql };
  }
  if (!found) throw new Error("send text rpc migration not found");
  return found;
}

describe("chat ban — text send RPC", () => {
  it("최신 RPC 정의에 채팅 이용 제한 검사가 있다", () => {
    const { name, sql } = latestSendTextRpcMigration();
    expect(name >= "20271202250000").toBe(true);
    expect(sql).toContain("s.sanction_type = 'chat_ban'");
    expect(sql).toContain("s.scope = 'platform'");
    expect(sql).toContain("s.revoked_at IS NULL");
    expect(sql).toContain("(s.end_at IS NULL OR s.end_at > now())");
    expect(sql).toContain("v_room.chat_domain IS DISTINCT FROM 'store_order'");
    expect(sql).toMatch(/NOT EXISTS \(\s*SELECT 1 FROM public\.store_orders so WHERE so\.community_messenger_room_id = p_room_id/);
    expect(sql).toContain("'error', 'chat_restricted'");
  });

  it("검사는 같은 메시지 재전송 확인 뒤, 새 저장(INSERT) 직전이다", () => {
    const { sql } = latestSendTextRpcMigration();
    const ban = sql.indexOf("'error', 'chat_restricted'");
    const insert = sql.indexOf("INSERT INTO public.community_messenger_messages");
    const dedupe = sql.indexOf("v_trim_client := nullif(trim(p_client_message_id), '')");
    expect(ban).toBeGreaterThan(0);
    expect(ban).toBeGreaterThan(dedupe);
    expect(ban).toBeLessThan(insert);
  });

  it("RPC 의 chat_restricted 는 업무 오류로 그대로 앱에 전달된다", () => {
    expect(MESSENGER_SEND_BUSINESS_ERROR_CODES.has("chat_restricted")).toBe(true);
    expect(resolveMessengerSendRpcPayloadError({ ok: false, error: "chat_restricted" })).toBe("chat_restricted");
    expect(resolveMessengerSendRpcPayloadError({ ok: false, error: "chat_restricted", rolledBack: true })).toBe(
      "chat_restricted"
    );
  });
});
