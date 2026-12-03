/**
 * telRING 채팅 이용 제한 (Owner 2026-12-02 「설계안과 시안대로 구현」 · `docs/audit/telring-admin-audit-2026-12-02.md` §5·§6-4 S9).
 *
 * - 저장 = `sanctions` 1행: `sanction_type='chat_ban'`, `scope='platform'` (운영 DB 허용 값 — DB 변경 없음),
 *   `end_at` null = 영구, 해제 = `revoked_at`·`revoked_by`·`revoke_reason`, 원 신고 = `source_report_id`·`source_report_kind`.
 * - 막는 곳 = 메신저 전송 서버 검사(`assert-messenger-room-send-allowed.ts`, 사진·파일·영상·음성 등) +
 *   글 메시지 전송 RPC `community_messenger_send_text_message` (마이그레이션 20271202250000) — 일반 1:1·그룹·거래 방.
 *   배달 주문 방은 주문 연락이 끊기지 않도록 제외(주문 방은 방 정지·읽기 전용으로 관리).
 * - 조회 오류 시 허용(전체 회원 전송이 막히지 않게 — 거래 제한 조회와 같은 선택).
 * 서버 전용 조회 + 순수 판정. NextResponse 등 라우트 의존 없음.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export const CHAT_BAN_SANCTION_TYPE = "chat_ban" as const;
export const CHAT_BAN_SCOPE = "platform" as const;
export {
  CHAT_BAN_PERIOD_DAYS,
  chatBanAppliesToRoom,
  chatBanEndAt,
  chatBanRowState,
  isChatBanPeriod,
  type ChatBanPeriod,
} from "@/lib/community-messenger/chat-ban/chat-ban-period";

export type ActiveChatBan = { id: string; end_at: string | null };

/** 유효한 채팅 이용 제한 1건 또는 null. */
export async function loadActiveChatBan(sb: SupabaseClient, userId: string): Promise<ActiveChatBan | null> {
  const uid = String(userId ?? "").trim();
  if (!uid) return null;
  try {
    const nowIso = new Date().toISOString();
    const { data, error } = await sb
      .from("sanctions")
      .select("id, end_at")
      .eq("user_id", uid)
      .eq("sanction_type", CHAT_BAN_SANCTION_TYPE)
      .eq("scope", CHAT_BAN_SCOPE)
      .is("revoked_at", null)
      .or(`end_at.is.null,end_at.gt.${nowIso}`)
      .order("end_at", { ascending: false, nullsFirst: true })
      .limit(1);
    if (error) {
      console.error("[chat-ban] lookup failed (allowing)", error.message);
      return null;
    }
    const row = Array.isArray(data) ? (data[0] as ActiveChatBan | undefined) : undefined;
    return row ?? null;
  } catch (e) {
    console.error("[chat-ban] lookup threw (allowing)", e instanceof Error ? e.message : e);
    return null;
  }
}

/**
 * 5단계(`docs/audit/telring-stage5-chat-ban-notice-design-2026-12-03.md` §3-1): 방 정보 응답의 입력창 안내용 조회.
 * 서버 인스턴스 메모리 30초 캐시(없음도 캐시) — 방을 여러 개 열어도 회원당 30초에 1회.
 * **발송 검사에는 쓰지 않는다** — 막는 판정은 `loadActiveChatBan`(캐시 없음) 그대로.
 */
export const CHAT_BAN_NOTICE_CACHE_TTL_MS = 30_000;
const CHAT_BAN_NOTICE_CACHE_MAX = 2_000;
const chatBanNoticeCache = new Map<string, { at: number; ban: ActiveChatBan | null }>();

export async function loadActiveChatBanCached(
  sb: SupabaseClient,
  userId: string,
  now: number = Date.now()
): Promise<ActiveChatBan | null> {
  const uid = String(userId ?? "").trim();
  if (!uid) return null;
  const hit = chatBanNoticeCache.get(uid);
  if (hit && now - hit.at < CHAT_BAN_NOTICE_CACHE_TTL_MS) {
    /** 캐시 안에서 기간이 끝난 제한은 없음으로 본다 */
    if (hit.ban?.end_at && new Date(hit.ban.end_at).getTime() <= now) return null;
    return hit.ban;
  }
  const ban = await loadActiveChatBan(sb, uid);
  if (chatBanNoticeCache.size >= CHAT_BAN_NOTICE_CACHE_MAX) {
    for (const [k, v] of chatBanNoticeCache) {
      if (now - v.at >= CHAT_BAN_NOTICE_CACHE_TTL_MS) chatBanNoticeCache.delete(k);
    }
    if (chatBanNoticeCache.size >= CHAT_BAN_NOTICE_CACHE_MAX) chatBanNoticeCache.clear();
  }
  chatBanNoticeCache.set(uid, { at: now, ban });
  return ban;
}

/** 관리자가 걸기·해제한 인스턴스에서는 바로 지운다(다른 인스턴스는 최대 30초). */
export function invalidateChatBanNoticeCache(userId: string): void {
  const uid = String(userId ?? "").trim();
  if (uid) chatBanNoticeCache.delete(uid);
}

/** 시험 전용 */
export function resetChatBanNoticeCacheForTests(): void {
  chatBanNoticeCache.clear();
}
