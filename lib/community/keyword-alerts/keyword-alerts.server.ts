/**
 * 정보 공유 키워드 알림 — 서버 전용 (docs/audit/info-share-read-audit-2026-12-05.md §7).
 * - 목록·추가·삭제: `community_keyword_alerts` (service_role — 클라이언트 직접 쓰기 잠금 규칙)
 * - 새 글 게시 때 1번 대조 → 키워드를 등록한 회원에게 기존 알림 경로로 1건 (본인·차단 관계 제외)
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { after } from "next/server";
import { appendUserNotification } from "@/lib/notifications/append-user-notification";
import { buildCommunityPostNotificationPath } from "@/lib/notifications/community-post-notification-destination";
import { loadNotificationUserLanguage } from "@/lib/notifications/notification-user-language";
import { notifySafeT } from "@/lib/notifications/notify-safe-translate";
import { notificationCopyMeta } from "@/lib/notifications/notification-stored-copy";
import { listBlockedEitherWayAmong } from "@/lib/community-messenger/social-relations";
import {
  COMMUNITY_KEYWORD_ALERT_MAX_PER_USER,
  communityKeywordAlertKey,
} from "@/lib/community/keyword-alerts/keyword-alert-contract";

export type CommunityKeywordAlertRow = { keyword: string; created_at: string };

export async function listCommunityKeywordAlerts(sb: SupabaseClient, userId: string): Promise<CommunityKeywordAlertRow[]> {
  const { data, error } = await sb
    .from("community_keyword_alerts")
    .select("keyword, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(COMMUNITY_KEYWORD_ALERT_MAX_PER_USER);
  if (error) throw error;
  return ((data ?? []) as CommunityKeywordAlertRow[]).map((r) => ({ keyword: String(r.keyword), created_at: String(r.created_at) }));
}

export type AddKeywordResult = { ok: true } | { ok: false; error: "keyword_alert_limit" | "save_failed" };

/** 이미 있으면 그대로 성공(같은 키워드 1개). 30개 넘으면 keyword_alert_limit. */
export async function addCommunityKeywordAlert(sb: SupabaseClient, userId: string, keyword: string): Promise<AddKeywordResult> {
  const { error } = await sb.from("community_keyword_alerts").insert({ user_id: userId, keyword });
  if (!error) return { ok: true };
  if (error.code === "23505") return { ok: true };
  if (String(error.message ?? "").includes("keyword_alert_limit")) return { ok: false, error: "keyword_alert_limit" };
  console.error("[community-keyword-alerts add]", error.message);
  return { ok: false, error: "save_failed" };
}

export async function removeCommunityKeywordAlert(sb: SupabaseClient, userId: string, keyword: string): Promise<boolean> {
  const { error } = await sb
    .from("community_keyword_alerts")
    .delete()
    .eq("user_id", userId)
    .eq("keyword_norm", communityKeywordAlertKey(keyword));
  if (error) {
    console.error("[community-keyword-alerts remove]", error.message);
    return false;
  }
  return true;
}

/**
 * 새 글 게시 직후 1번 (응답 뒤 `after`). 글 = 제목 + 본문 (#태그는 본문 안에 있음).
 * 받는 사람 = 글에 든 키워드를 등록한 회원 − 작성자 − 차단 관계. 한 사람에게 한 글당 1건(dedupe).
 */
export async function notifyCommunityKeywordAlertsForNewPost(
  sb: SupabaseClient,
  args: { postId: string; authorId: string; title: string; content: string }
): Promise<{ sent: number }> {
  const text = `${args.title ?? ""}\n${args.content ?? ""}`.slice(0, 20000);
  const { data, error } = await sb.rpc("community_keyword_alert_matches", {
    p_text: text,
    p_author_id: args.authorId,
  });
  if (error) {
    console.error("[community-keyword-alerts match]", error.message);
    return { sent: 0 };
  }
  const matches = ((data ?? []) as Array<{ user_id: string; keyword: string }>).filter(
    (m) => m.user_id && m.user_id !== args.authorId
  );
  if (!matches.length) return { sent: 0 };
  const blocked = await listBlockedEitherWayAmong(
    args.authorId,
    matches.map((m) => m.user_id)
  );
  /** 차단 조회 실패면 보내지 않는다 — 차단한 사람에게 알림이 가는 것보다 안전 */
  if (blocked === null) return { sent: 0 };
  const title = (args.title ?? "").trim().slice(0, 80);
  const targets = matches.filter((m) => !blocked.has(m.user_id));
  let sent = 0;
  /** 받는 사람이 많아도 함수 시간 안에 끝나게 20명씩 함께 보낸다 */
  for (let i = 0; i < targets.length; i += 20) {
    const results = await Promise.allSettled(targets.slice(i, i + 20).map((m) => sendOne(m)));
    sent += results.filter((r) => r.status === "fulfilled").length;
    const failed = results.filter((r) => r.status === "rejected").length;
    if (failed) console.warn("[community keyword alert] send failed", { postId: args.postId, failed });
  }
  return { sent };

  async function sendOne(m: { user_id: string; keyword: string }): Promise<void> {
    const lang = await loadNotificationUserLanguage(sb, m.user_id);
    const vars = { keyword: m.keyword, title };
    await appendUserNotification(sb, {
      user_id: m.user_id,
      /** 라운지 댓글·좋아요 알림과 같은 종류 — "system" 이면 알림 목록 아이콘이 자물쇠(시스템)로 나온다 (2026-12-05 실기) */
      notification_type: "report",
      push_kind: "community",
      domain: "community_chat",
      ref_id: args.postId,
      dedupe_key: `community_keyword_alert:${m.user_id}:${args.postId}`,
      title: notifySafeT(lang, "notify_community_keyword_alert_title", { vars }),
      body: notifySafeT(lang, "notify_community_keyword_alert_body", { vars }),
      link_url: buildCommunityPostNotificationPath(args.postId),
      meta: {
        kind: "community_keyword_alert",
        post_id: args.postId,
        keyword: m.keyword,
        ...notificationCopyMeta({
          titleKey: "notify_community_keyword_alert_title",
          messageKey: "notify_community_keyword_alert_body",
          vars,
        }),
      },
    });
  }
}

/**
 * 새 글 게시 직후 호출 — 응답을 늦추지 않고 응답 뒤 키워드 알림을 보낸다(회원 글·관리자 글 공용).
 * `after()` 는 요청 안에서만 쓸 수 있다 — 요청 밖(시험·스크립트)이면 바로 비동기로 돌린다(기존 `incoming-call-voip-dispatch` 와 같은 방식).
 */
export function scheduleCommunityKeywordAlertsForNewPost(
  sb: SupabaseClient,
  args: { postId: string; authorId: string; title: string; content: string }
): void {
  const run = () =>
    notifyCommunityKeywordAlertsForNewPost(sb, args).catch((e) =>
      console.error("[community keyword alerts]", e instanceof Error ? e.message : e)
    );
  try {
    after(run);
  } catch {
    void run();
  }
}
