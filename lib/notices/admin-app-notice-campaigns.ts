/**
 * 공지 ↔ 알림 캠페인 묶기 (플랫폼 감사 v3 §3-10). 순수 함수 — 서버 API·시험 공용.
 */

export type AppNoticeCampaignRow = {
  id: string;
  title?: string | null;
  status: string;
  channel?: string | null;
  sent_at?: string | null;
  scheduled_at?: string | null;
  created_at?: string | null;
  target_payload?: unknown;
};

export type AppNoticeCampaignSummary = {
  id: string;
  title: string;
  status: string;
  channel: string | null;
  /** 보낸 시각 → 예약 시각 → 만든 시각 */
  at: string | null;
};

export type AppNoticeCampaignGroup = {
  latest: AppNoticeCampaignSummary;
  count: number;
  items?: AppNoticeCampaignSummary[];
};

export function readCampaignAppNoticeId(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  const p = payload as Record<string, unknown>;
  if (typeof p.appNoticeId === "string" && p.appNoticeId.trim()) return p.appNoticeId.trim();
  if (typeof p.content_id === "string") return p.content_id.trim();
  return "";
}

function summarize(row: AppNoticeCampaignRow): AppNoticeCampaignSummary {
  return {
    id: String(row.id),
    title: String(row.title ?? ""),
    status: String(row.status ?? ""),
    channel: row.channel ? String(row.channel) : null,
    at: row.sent_at ?? row.scheduled_at ?? row.created_at ?? null,
  };
}

/** 행은 created_at 내림차순으로 들어온다 → 공지별 첫 행 = 최신. */
export function groupAppNoticeCampaigns(
  rows: readonly AppNoticeCampaignRow[],
  ids: readonly string[],
  withHistory: boolean
): Record<string, AppNoticeCampaignGroup> {
  const wanted = new Set(ids);
  const out: Record<string, AppNoticeCampaignGroup> = {};
  for (const row of rows) {
    const nid = readCampaignAppNoticeId(row.target_payload);
    if (!nid || !wanted.has(nid)) continue;
    const s = summarize(row);
    const g = out[nid];
    if (!g) {
      out[nid] = { latest: s, count: 1, ...(withHistory ? { items: [s] } : {}) };
    } else {
      g.count += 1;
      if (withHistory) g.items?.push(s);
    }
  }
  return out;
}
