/**
 * 알림 › 발송 내역 — 서버 조회 (읽기만 · 감사 2026-12-02 페이지 5 「발송 경로가 5곳」 · 시안 ③).
 *
 * 출처별 표·조건:
 * - 직접 보냄·이벤트: `admin_notification_campaigns` (is_qa=false · 삭제 안 함 · sent_at 있음). 이벤트 = create_request_id
 *   `event-dist-push:` / `event-dist-bell:` 접두 → 이벤트 id 별 한 줄. 숫자는 쪽 안의 줄만
 *   `admin_notification_campaign_occurrences`(기준 회차) + `notification_campaign_deliveries`(회원 단위).
 * - 앱 업데이트: `notification_events`(display_payload.legacyMeta.kind = app_release) + 붙은 `notification_deliveries.status`
 *   + `app_releases`(출시 기록 유무).
 * - 매장 공지: `audit_logs`(target_type app_notice · action app_notice.notify_store_owners) + 쪽 안 `app_notices` 제목.
 * - 시험 푸시: `notification_events`(dedupe_key `admin-test:%`) + 붙은 `notification_deliveries.status` + 쪽 안 `profiles` 이름.
 *
 * 고른 출처만 읽는다 (어드민 감사 9단계 NS8 · 2026-12-04): 「전체」만 다섯 출처를 다 읽고, 출처 탭은 그 출처 표만 —
 * 그때 `counts` 에는 읽은 출처 숫자만 있다(화면은 앞서 받은 숫자를 유지).
 *
 * 읽기 상한(1,000행 단위): 캠페인 3쪽 · 업데이트 안내 5쪽 · 매장 공지 감사 1쪽 · 시험 푸시 1쪽 · 회차 2쪽 · 발송 기록 5쪽.
 * 상한에 닿으면 `truncated` 를 알리고, 발송 기록이 잘린 쪽의 캠페인 숫자는 「—」(꾸민 숫자 금지).
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  authorDisplayName,
  isNotYetDueOccurrence,
  pickLatestDeliveredOccurrence,
  type CampaignDeliveryLite,
} from "@/lib/admin/notification-campaigns/campaign-list-service";
import {
  appReleaseGroupKey,
  appReleaseGroupNote,
  buildCampaignHistoryHeads,
  eventHistoryChannels,
  groupAppReleaseNotices,
  groupOwnerNoticeAudits,
  mergeOwnerNoticeDeliveries,
  historyCounts,
  pageHistoryHeads,
  type AppReleaseNoticeLite,
  type OwnerNoticeEventLite,
  type HistoryCampaignHead,
  type HistoryQuery,
  type HistoryRow,
  type HistoryRowHead,
  type HistorySource,
  type OwnerNotifyAuditLite,
  type TestPushHistoryHead,
} from "@/lib/admin/notification-history/history-model";
import { historyStatsFromDeliveries, type HistoryStats } from "@/lib/admin/notification-history/history-stats";

const PAGE = 1000;
export const HISTORY_READ_CAPS = {
  campaignPages: 3,
  appReleaseNoticePages: 5,
  occurrencePages: 2,
  deliveryPages: 5,
  /** 매장 공지 알림 행 — 사장님 수 × 공지 수 (운영 12-03 0행) */
  ownerNoticeEventPages: 5,
} as const;

const CAMPAIGN_HEAD_COLUMNS =
  "id, title, body, target_type, channel, send_mode, is_qa, sent_at, create_request_id, target_payload";

export const OWNER_NOTIFY_AUDIT_ACTION = "app_notice.notify_store_owners";

type Paged<T> = { rows: T[]; truncated: boolean };

async function readCampaignHeads(svc: SupabaseClient): Promise<Paged<HistoryCampaignHead>> {
  const rows: HistoryCampaignHead[] = [];
  for (let p = 0; p < HISTORY_READ_CAPS.campaignPages; p += 1) {
    const { data, error } = await svc
      .from("admin_notification_campaigns")
      .select(CAMPAIGN_HEAD_COLUMNS)
      .eq("is_qa", false)
      .is("archived_at", null)
      .not("sent_at", "is", null)
      .order("sent_at", { ascending: false })
      .order("id", { ascending: false })
      .range(p * PAGE, p * PAGE + PAGE - 1);
    if (error) throw new Error(`history_campaigns_read_failed:${error.message}`);
    const chunk = (data ?? []) as unknown as HistoryCampaignHead[];
    rows.push(...chunk);
    if (chunk.length < PAGE) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

type NoticeRaw = {
  created_at: string;
  read_at: string | null;
  platform: string | null;
  version: string | null;
  version_code: string | null;
  notification_deliveries: Array<{ status: string | null }> | null;
};

async function readAppReleaseNotices(svc: SupabaseClient): Promise<Paged<AppReleaseNoticeLite>> {
  const rows: AppReleaseNoticeLite[] = [];
  for (let p = 0; p < HISTORY_READ_CAPS.appReleaseNoticePages; p += 1) {
    const { data, error } = await svc
      .from("notification_events")
      .select(
        "id, created_at, read_at, platform:display_payload->legacyMeta->>platform, version:display_payload->legacyMeta->>version, version_code:display_payload->legacyMeta->>version_code, notification_deliveries(status)"
      )
      .eq("display_payload->legacyMeta->>kind", "app_release")
      // 최신순 — 상한(5,000행)에 닿아도 가장 최근 출시가 빠지지 않게 (재감사). 묶을 때 다시 시각순 정렬한다.
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(p * PAGE, p * PAGE + PAGE - 1);
    if (error) throw new Error(`history_app_release_read_failed:${error.message}`);
    const chunk = (data ?? []) as unknown as NoticeRaw[];
    for (const n of chunk) {
      rows.push({
        created_at: n.created_at,
        read_at: n.read_at,
        platform: n.platform,
        version: n.version,
        version_code: n.version_code,
        delivery_statuses: (n.notification_deliveries ?? []).map((d) => String(d.status ?? "")),
      });
    }
    if (chunk.length < PAGE) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

async function readAppReleaseRecords(svc: SupabaseClient) {
  const { data, error } = await svc.from("app_releases").select("platform, version_name, version_code, released_at, source");
  if (error) throw new Error(`history_app_releases_read_failed:${error.message}`);
  return ((data ?? []) as Array<Record<string, unknown>>).map((r) => ({
    platform: String(r.platform ?? ""),
    version_name: typeof r.version_name === "string" ? r.version_name : null,
    version_code: typeof r.version_code === "number" ? r.version_code : null,
    released_at: typeof r.released_at === "string" ? r.released_at : null,
    source: typeof r.source === "string" ? r.source : null,
  }));
}

async function readOwnerNotifyAudits(svc: SupabaseClient): Promise<Paged<OwnerNotifyAuditLite>> {
  const { data, error } = await svc
    .from("audit_logs")
    .select("target_id, created_at, after_json")
    .eq("target_type", "app_notice")
    .eq("action", OWNER_NOTIFY_AUDIT_ACTION)
    .order("created_at", { ascending: false })
    .range(0, PAGE - 1);
  if (error) throw new Error(`history_owner_notice_read_failed:${error.message}`);
  const rows = ((data ?? []) as Array<Record<string, unknown>>)
    .filter((r) => r.target_id != null && typeof r.created_at === "string")
    .map((r) => ({ target_id: String(r.target_id), created_at: String(r.created_at), after_json: r.after_json }));
  return { rows, truncated: rows.length >= PAGE };
}

type OwnerEventRaw = {
  user_id: string;
  created_at: string;
  read_at: string | null;
  notice_id: string | null;
  notification_deliveries: Array<{ status: string | null }> | null;
};

/** 매장 공지로 나간 알림 행 (2단계 — 감사 기록 숫자 대신 실제 받은·읽음·푸시). 부분 인덱스 notification_events_owner_announcement_created_idx. */
async function readOwnerNoticeEvents(svc: SupabaseClient): Promise<Paged<OwnerNoticeEventLite>> {
  const rows: OwnerNoticeEventLite[] = [];
  for (let p = 0; p < HISTORY_READ_CAPS.ownerNoticeEventPages; p += 1) {
    const { data, error } = await svc
      .from("notification_events")
      .select(
        "user_id, created_at, read_at, notice_id:display_payload->legacyMeta->>owner_announcement_id, notification_deliveries(status)"
      )
      .like("dedupe_key", "admin:owner_announcement:%")
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(p * PAGE, p * PAGE + PAGE - 1);
    if (error) throw new Error(`history_owner_notice_events_read_failed:${error.message}`);
    const chunk = (data ?? []) as unknown as OwnerEventRaw[];
    for (const r of chunk) {
      if (!r.notice_id) continue;
      rows.push({
        notice_id: String(r.notice_id),
        user_id: String(r.user_id),
        created_at: String(r.created_at),
        read_at: r.read_at,
        delivery_statuses: (r.notification_deliveries ?? []).map((d) => String(d.status ?? "")),
      });
    }
    if (chunk.length < PAGE) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

type TestRaw = {
  id: string;
  user_id: string;
  title: string | null;
  body: string | null;
  created_at: string;
  read_at: string | null;
  notification_deliveries: Array<{ status: string | null }> | null;
};

async function readTestPushes(svc: SupabaseClient): Promise<Paged<TestPushHistoryHead>> {
  const { data, error } = await svc
    .from("notification_events")
    .select("id, user_id, title, body, created_at, read_at, notification_deliveries(status)")
    .like("dedupe_key", "admin-test:%")
    .order("created_at", { ascending: false })
    .range(0, PAGE - 1);
  if (error) throw new Error(`history_test_push_read_failed:${error.message}`);
  const rows = ((data ?? []) as unknown as TestRaw[]).map((r) => {
    const statuses = (r.notification_deliveries ?? []).map((d) => String(d.status ?? ""));
    return {
      event_id: String(r.id),
      user_id: String(r.user_id),
      title: r.title,
      body: r.body,
      created_at: r.created_at,
      read_at: r.read_at,
      push_sent: statuses.filter((s) => s === "sent").length,
      push_failed: statuses.filter((s) => s === "failed").length,
    };
  });
  return { rows, truncated: rows.length >= PAGE };
}

type OccLite = Record<string, unknown> & { id: string; campaign_id: string };

async function readOccurrences(svc: SupabaseClient, campaignIds: string[]): Promise<Paged<OccLite>> {
  const rows: OccLite[] = [];
  if (!campaignIds.length) return { rows, truncated: false };
  for (let p = 0; p < HISTORY_READ_CAPS.occurrencePages; p += 1) {
    const { data, error } = await svc
      .from("admin_notification_campaign_occurrences")
      .select("id, campaign_id, sequence_number, trigger_type, status, scheduled_for, completed_at")
      .in("campaign_id", campaignIds)
      .order("id", { ascending: true })
      .range(p * PAGE, p * PAGE + PAGE - 1);
    if (error) throw new Error(`history_occurrences_read_failed:${error.message}`);
    const chunk = (data ?? []) as unknown as OccLite[];
    rows.push(...chunk);
    if (chunk.length < PAGE) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

async function readDeliveries(svc: SupabaseClient, occurrenceIds: string[]): Promise<Paged<CampaignDeliveryLite>> {
  const rows: CampaignDeliveryLite[] = [];
  if (!occurrenceIds.length) return { rows, truncated: false };
  for (let p = 0; p < HISTORY_READ_CAPS.deliveryPages; p += 1) {
    const { data, error } = await svc
      .from("notification_campaign_deliveries")
      .select("occurrence_id, user_id, channel, status, skip_reason")
      .in("occurrence_id", occurrenceIds)
      .order("id", { ascending: true })
      .range(p * PAGE, p * PAGE + PAGE - 1);
    if (error) throw new Error(`history_deliveries_read_failed:${error.message}`);
    const chunk = (data ?? []) as unknown as CampaignDeliveryLite[];
    rows.push(...chunk);
    if (chunk.length < PAGE) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

export type NotificationHistoryResult = {
  ok: true;
  rows: HistoryRow[];
  total: number;
  page: number;
  page_size: number;
  /** 읽은 출처의 건수 — 출처 탭을 고르면 그 출처(직접 보냄·이벤트는 함께)만 */
  counts: Partial<Record<HistorySource, number>>;
  /** 읽기 상한에 닿음 — 목록·숫자가 전부가 아님 */
  truncated: boolean;
};

export async function listNotificationHistory(svc: SupabaseClient, q: HistoryQuery): Promise<NotificationHistoryResult> {
  const want = (...sources: HistorySource[]) => q.source === "all" || sources.includes(q.source);
  const none = <T,>(): Promise<Paged<T>> => Promise.resolve({ rows: [], truncated: false });
  const [campaigns, notices, releases, audits, ownerEvents, tests] = await Promise.all([
    want("direct", "event") ? readCampaignHeads(svc) : none<HistoryCampaignHead>(),
    want("app_release") ? readAppReleaseNotices(svc) : none<AppReleaseNoticeLite>(),
    want("app_release") ? readAppReleaseRecords(svc) : Promise.resolve([]),
    want("owner_notice") ? readOwnerNotifyAudits(svc) : none<OwnerNotifyAuditLite>(),
    want("owner_notice") ? readOwnerNoticeEvents(svc) : none<OwnerNoticeEventLite>(),
    want("test_push") ? readTestPushes(svc) : none<TestPushHistoryHead>(),
  ]);

  const heads: HistoryRowHead[] = [
    ...buildCampaignHistoryHeads(campaigns.rows),
    ...groupAppReleaseNotices(notices.rows, releases).map(
      (g): HistoryRowHead => ({
        source: "app_release",
        key: `app_release:${appReleaseGroupKey(g.platform, g.version_code, g.version_name)}`,
        sort_at: g.first_at,
        group: g,
      })
    ),
    ...mergeOwnerNoticeDeliveries(groupOwnerNoticeAudits(audits.rows), ownerEvents.rows).map(
      (n): HistoryRowHead => ({ source: "owner_notice", key: `owner_notice:${n.notice_id}`, sort_at: n.first_at, notice: n })
    ),
    ...tests.rows.map(
      (t): HistoryRowHead => ({ source: "test_push", key: `test_push:${t.event_id}`, sort_at: t.created_at, test: t })
    ),
  ];
  const allCounts = historyCounts(heads);
  const counts: Partial<Record<HistorySource, number>> = {};
  for (const src of Object.keys(allCounts) as HistorySource[]) {
    if (want(src) || (src === "event" && want("direct")) || (src === "direct" && want("event"))) counts[src] = allCounts[src];
  }
  const { total, page, items } = pageHistoryHeads(heads, q);

  // ---- 쪽 안의 줄만 숫자·이름을 채운다 ----
  const pageCampaigns: HistoryCampaignHead[] = [];
  for (const h of items) {
    if (h.source === "direct") pageCampaigns.push(h.campaign);
    else if (h.source === "event") pageCampaigns.push(...h.campaigns);
  }
  const noticeIds = items.flatMap((h) => (h.source === "owner_notice" ? [h.notice.notice_id] : []));
  const testUserIds = [...new Set(items.flatMap((h) => (h.source === "test_push" ? [h.test.user_id] : [])))];

  const [occ, noticeTitles, names] = await Promise.all([
    readOccurrences(svc, pageCampaigns.map((c) => c.id)),
    noticeIds.length
      ? svc.from("app_notices").select("id, title, deleted_at").in("id", noticeIds)
      : Promise.resolve({ data: [] as unknown[], error: null }),
    testUserIds.length
      ? svc.from("profiles").select("id, display_name, nickname, username").in("id", testUserIds)
      : Promise.resolve({ data: [] as unknown[], error: null }),
  ]);
  if (noticeTitles.error) throw new Error(`history_notice_titles_read_failed:${noticeTitles.error.message}`);
  if (names.error) throw new Error(`history_profiles_read_failed:${names.error.message}`);

  const occByCampaign = new Map<string, OccLite[]>();
  for (const o of occ.rows) {
    const list = occByCampaign.get(String(o.campaign_id)) ?? [];
    list.push(o);
    occByCampaign.set(String(o.campaign_id), list);
  }
  const nowMs = Date.now();
  const statsOccByCampaign = new Map<string, string>();
  const firstSendByCampaign = new Map<string, string>();
  for (const c of pageCampaigns) {
    const list = occByCampaign.get(c.id) ?? [];
    const pick = pickLatestDeliveredOccurrence(list, nowMs);
    if (pick) statsOccByCampaign.set(c.id, String(pick.id));
    let first: string | null = null;
    for (const o of list) {
      if (String(o.trigger_type ?? "") === "test" || isNotYetDueOccurrence(o, nowMs)) continue;
      const at = typeof o.completed_at === "string" ? o.completed_at : null;
      if (at && (!first || at < first)) first = at;
    }
    if (first) firstSendByCampaign.set(c.id, first);
  }
  const deliveries = await readDeliveries(svc, [...new Set(statsOccByCampaign.values())]);
  const deliveriesByOcc = new Map<string, CampaignDeliveryLite[]>();
  for (const d of deliveries.rows) {
    const k = String(d.occurrence_id ?? "");
    const list = deliveriesByOcc.get(k) ?? [];
    list.push(d);
    deliveriesByOcc.set(k, list);
  }
  const statsOf = (cs: HistoryCampaignHead[]): HistoryStats | null => {
    if (occ.truncated || deliveries.truncated) return null;
    // 반복 알림은 알림 보내기 목록과 같이 숫자 대신 「—」(회차별 결과는 상세에서)
    if (cs.some((c) => c.send_mode === "recurring")) return null;
    const rows: CampaignDeliveryLite[] = [];
    let any = false;
    for (const c of cs) {
      const occId = statsOccByCampaign.get(c.id);
      if (!occId) continue;
      any = true;
      rows.push(...(deliveriesByOcc.get(occId) ?? []));
    }
    return any ? historyStatsFromDeliveries(rows) : null;
  };
  const titleById = new Map<string, { title: string; deleted: boolean }>();
  for (const n of (noticeTitles.data ?? []) as Array<Record<string, unknown>>) {
    titleById.set(String(n.id), { title: String(n.title ?? ""), deleted: n.deleted_at != null });
  }
  const nameById = new Map<string, string | null>();
  for (const p of (names.data ?? []) as Array<Record<string, unknown>>) nameById.set(String(p.id), authorDisplayName(p));

  const rows: HistoryRow[] = items.map((h): HistoryRow => {
    switch (h.source) {
      case "direct": {
        const c = h.campaign;
        const st = statsOf([c]);
        return {
          key: h.key,
          source: "direct",
          first_at: firstSendByCampaign.get(c.id) ?? h.sort_at,
          title: String(c.title ?? ""),
          sub: c.body ? { kind: "text", text: String(c.body).slice(0, 160) } : null,
          audience: { kind: "target_type", value: String(c.target_type ?? "") },
          received: st?.received ?? null,
          read: st?.read ?? null,
          push_ok: c.channel === "in_app_only" ? null : st?.push_ok ?? null,
          link: { kind: "href", href: `/admin/notifications/${encodeURIComponent(c.id)}` },
        };
      }
      case "event": {
        const st = statsOf(h.campaigns);
        const channels = eventHistoryChannels(h.campaigns);
        return {
          key: h.key,
          source: "event",
          first_at: h.sort_at,
          title: String(h.campaigns[0]?.title ?? ""),
          sub: { kind: "event_channels", channels },
          audience: { kind: "target_type", value: String(h.campaigns[0]?.target_type ?? "") },
          received: st?.received ?? null,
          read: st?.read ?? null,
          push_ok: channels.includes("push") ? st?.push_ok ?? null : null,
          link: { kind: "href", href: `/admin/platform-events/${encodeURIComponent(h.event_id)}` },
        };
      }
      case "app_release": {
        const g = h.group;
        return {
          key: h.key,
          source: "app_release",
          first_at: g.first_at,
          title: "",
          sub: { kind: "app_release", note: appReleaseGroupNote(g) },
          audience: { kind: "old_version" },
          received: g.notified,
          read: g.read,
          push_ok: g.push_ok,
          app_release: {
            platform: g.platform,
            version_code: g.version_code,
            version_name: g.version_name,
            version_first: g.version_first,
            version_last: g.version_last,
            released_at: g.released_at,
            release_source: g.release_source,
          },
          link: { kind: "app_release_recipients", platform: g.platform, version_code: g.version_code, version_name: g.version_name },
        };
      }
      case "owner_notice": {
        const n = h.notice;
        const t = titleById.get(n.notice_id);
        return {
          key: h.key,
          source: "owner_notice",
          first_at: n.first_at,
          title: t?.title ?? "",
          sub: { kind: "owner_notice", recipients: n.recipients, failed: n.failed, deleted: !t || t.deleted },
          audience: { kind: "owner_audience", value: n.audience },
          // 실제 알림 행이 있으면 그 숫자(중복 없이), 없으면 감사 기록 숫자
          received: n.delivered?.received ?? n.sent,
          read: n.delivered?.read ?? null,
          push_ok: n.delivered?.push_ok ?? null,
          link: { kind: "href", href: "/admin/stores/owner-notices" },
        };
      }
      case "test_push": {
        const t = h.test;
        return {
          key: h.key,
          source: "test_push",
          first_at: t.created_at,
          title: String(t.title ?? ""),
          sub: { kind: "test_push", failed: t.push_failed },
          audience: { kind: "member", name: nameById.get(t.user_id) ?? null, user_id: t.user_id },
          // 시험 푸시는 회원 알림함에 나오지 않는다(`inbox-events-merge.ts` INBOX_EXCLUDED_EVENT_TYPES) → 받은 회원 = 푸시 도착, 읽음 「—」
          received: t.push_sent > 0 ? 1 : 0,
          read: null,
          push_ok: t.push_sent > 0 ? 1 : 0,
          link: { kind: "href", href: "/admin/push-devices" },
        };
      }
    }
  });

  return {
    ok: true,
    rows,
    total,
    page,
    page_size: q.pageSize,
    counts,
    truncated:
      campaigns.truncated ||
      notices.truncated ||
      audits.truncated ||
      ownerEvents.truncated ||
      tests.truncated ||
      occ.truncated ||
      deliveries.truncated,
  };
}
