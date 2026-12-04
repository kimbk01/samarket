/**
 * 알림이 여는 원본 — 이벤트 id(`platform_event_id`) · 고객센터 글 id(`appNoticeId` / `content_id`).
 * 목록 API(이름 붙이기)·목록 화면·상세 화면이 같은 판정을 쓴다 (어드민 감사 9단계 NS8 · 2026-12-04). 순수 함수.
 */

/** Platform Event source identity (Event Dist Push/Bell) — not app-notice content_id. */
export function readLinkedPlatformEventId(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  const p = payload as Record<string, unknown>;
  if (typeof p.platform_event_id === "string") return p.platform_event_id.trim();
  return "";
}

/** 고객센터 글(공지·업데이트·이벤트 글) id */
export function readLinkedContentId(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  const p = payload as Record<string, unknown>;
  if (typeof p.appNoticeId === "string") return p.appNoticeId.trim();
  if (typeof p.content_id === "string") return p.content_id.trim();
  return "";
}

/** 목록 줄의 「누르면 열리는 화면」 이름 — 쪽 안의 원본만 서버가 한 번에 읽어 붙인다. title null = 원본을 찾지 못함 */
export type CampaignLinkLabel =
  | { kind: "event"; id: string; title: string | null; content_type: null }
  | { kind: "content"; id: string; title: string | null; content_type: string | null };
