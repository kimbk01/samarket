/**
 * 알림 › 발송 내역 (docs/audit/admin-notifications-audit-2026-12-02.md 「설계 · 발송 내역」 · 시안 ③ · Owner 「1단계 진행」 2026-12-02).
 * 화면·서버가 함께 쓰는 순수 규칙 — 출처 판정 · 이벤트 2건 합치기 · 앱 업데이트 묶음 · 정렬·페이지.
 * 화면 문구는 넣지 않는다(코드 값만 — 화면이 카탈로그 키로 바꾼다).
 */
export const HISTORY_SOURCES = ["direct", "event", "app_release", "owner_notice", "test_push"] as const;
export type HistorySource = (typeof HISTORY_SOURCES)[number];
export type HistorySourceFilter = "all" | HistorySource;

export const HISTORY_DEFAULT_PAGE_SIZE = 20;
export const HISTORY_MAX_PAGE_SIZE = 100;

/** 이벤트 노출 설정이 만드는 발송 알림의 중복 방지 키 접두 (`save-event-distribution.ts` materializePush·materializeBell). */
export const EVENT_DIST_PUSH_PREFIX = "event-dist-push:";
export const EVENT_DIST_BELL_PREFIX = "event-dist-bell:";
/** 시험 샌드박스 표시 (`campaign-test-send-service.ts` TEST_SANDBOX_PAYLOAD_KEY) */
const TEST_SANDBOX_KEY = "test_sandbox";

export type HistoryQuery = { source: HistorySourceFilter; page: number; pageSize: number };

export function parseHistoryQuery(sp: URLSearchParams): HistoryQuery {
  const raw = sp.get("source")?.trim() ?? "";
  const source: HistorySourceFilter = (HISTORY_SOURCES as readonly string[]).includes(raw) ? (raw as HistorySource) : "all";
  const pageN = Math.floor(Number(sp.get("page") ?? "1"));
  const sizeN = Math.floor(Number(sp.get("pageSize") ?? sp.get("page_size") ?? String(HISTORY_DEFAULT_PAGE_SIZE)));
  const page = Number.isFinite(pageN) && pageN >= 1 ? Math.min(pageN, 1000) : 1;
  const pageSize =
    Number.isFinite(sizeN) && sizeN >= 1 ? Math.min(sizeN, HISTORY_MAX_PAGE_SIZE) : HISTORY_DEFAULT_PAGE_SIZE;
  return { source, page, pageSize };
}

/* ---------------------------------- 알림 보내기 캠페인 ---------------------------------- */

export type HistoryCampaignHead = {
  id: string;
  title: string | null;
  body: string | null;
  target_type: string | null;
  channel: string | null;
  send_mode: string | null;
  is_qa: boolean | null;
  sent_at: string | null;
  create_request_id: string | null;
  target_payload: unknown;
};

/** 캠페인 출처 — null = 발송 내역에 넣지 않음(시험 샌드박스·QA). */
export function campaignHistorySource(c: Pick<HistoryCampaignHead, "is_qa" | "create_request_id" | "target_payload">):
  | { source: "direct" }
  | { source: "event"; eventId: string; channel: "push" | "bell" }
  | null {
  const payload = c.target_payload && typeof c.target_payload === "object" ? (c.target_payload as Record<string, unknown>) : {};
  if (c.is_qa === true || payload[TEST_SANDBOX_KEY] === true || payload[TEST_SANDBOX_KEY] === "true") return null;
  const crq = String(c.create_request_id ?? "");
  if (crq.startsWith(EVENT_DIST_PUSH_PREFIX) || crq.startsWith(EVENT_DIST_BELL_PREFIX)) {
    const isPush = crq.startsWith(EVENT_DIST_PUSH_PREFIX);
    const fromKey = crq.slice((isPush ? EVENT_DIST_PUSH_PREFIX : EVENT_DIST_BELL_PREFIX).length).trim();
    const fromPayload = typeof payload.platform_event_id === "string" ? payload.platform_event_id.trim() : "";
    const eventId = fromKey || fromPayload;
    if (eventId) return { source: "event", eventId, channel: isPush ? "push" : "bell" };
  }
  return { source: "direct" };
}

/** 한 줄 (목록 단계 — 숫자는 쪽 안의 줄만 나중에 채운다) */
export type HistoryRowHead =
  | {
      source: "direct";
      key: string;
      sort_at: string;
      campaign: HistoryCampaignHead;
    }
  | {
      source: "event";
      key: string;
      sort_at: string;
      event_id: string;
      /** 푸시만 · 알림함만 캠페인 (보낸 것만, 1~2건) */
      campaigns: HistoryCampaignHead[];
    }
  | { source: "app_release"; key: string; sort_at: string; group: AppReleaseHistoryGroup }
  | { source: "owner_notice"; key: string; sort_at: string; notice: OwnerNoticeHistoryHead }
  | { source: "test_push"; key: string; sort_at: string; test: TestPushHistoryHead };

/**
 * 보낸 캠페인 → 직접 보냄 줄 + 이벤트 줄. **한 이벤트의 푸시만·알림함만 2건은 한 줄**(감사 5-1).
 * 이벤트 줄의 첫 발송 = 두 캠페인 중 먼저 보낸 시각.
 */
export function buildCampaignHistoryHeads(campaigns: readonly HistoryCampaignHead[]): HistoryRowHead[] {
  const out: HistoryRowHead[] = [];
  const events = new Map<string, HistoryCampaignHead[]>();
  for (const c of campaigns) {
    if (!c.sent_at) continue;
    const src = campaignHistorySource(c);
    if (!src) continue;
    if (src.source === "direct") {
      out.push({ source: "direct", key: `direct:${c.id}`, sort_at: c.sent_at, campaign: c });
      continue;
    }
    const list = events.get(src.eventId) ?? [];
    list.push(c);
    events.set(src.eventId, list);
  }
  for (const [eventId, list] of events) {
    const sorted = [...list].sort((a, b) => String(a.sent_at).localeCompare(String(b.sent_at)));
    out.push({ source: "event", key: `event:${eventId}`, sort_at: String(sorted[0].sent_at), event_id: eventId, campaigns: sorted });
  }
  return out;
}

/** 이벤트 줄의 전달 방법 (보조줄) */
export function eventHistoryChannels(campaigns: readonly Pick<HistoryCampaignHead, "create_request_id">[]): Array<"push" | "bell"> {
  const set = new Set<"push" | "bell">();
  for (const c of campaigns) {
    const crq = String(c.create_request_id ?? "");
    if (crq.startsWith(EVENT_DIST_PUSH_PREFIX)) set.add("push");
    else if (crq.startsWith(EVENT_DIST_BELL_PREFIX)) set.add("bell");
  }
  return (["push", "bell"] as const).filter((c) => set.has(c));
}

/* ---------------------------------- 앱 업데이트 안내 ---------------------------------- */

export type AppReleaseNoticeLite = {
  created_at: string;
  read_at: string | null;
  platform: string | null;
  version: string | null;
  version_code: string | null;
  /** 이 안내의 푸시 발송 기록(`notification_deliveries.status`) */
  delivery_statuses: readonly string[];
};

export type AppReleaseRecordLite = {
  platform: string;
  version_name: string | null;
  version_code: number | null;
  released_at?: string | null;
  source?: string | null;
};

export type AppReleaseHistoryGroup = {
  platform: string;
  version_code: number | null;
  /**
   * 버전 번호가 없는 안내를 묶은 버전 이름 (iOS — App Store 조회는 빌드 번호를 주지 않아 안내가 이름만 갖는다).
   * 번호로 묶인 줄은 null. 둘 다 없으면 「버전 정보 없음」 한 줄.
   */
  version_name: string | null;
  /** 가장 먼저 · 가장 나중 안내의 버전 이름 (버전 번호 없는 옛 기록은 여러 출시가 섞인다) */
  version_first: string;
  version_last: string;
  /** 출시 기록(app_releases)에 같은 플랫폼·번호가 있다 */
  has_release_record: boolean;
  /** 출시 기록의 출시 시각·출처 (기록 없으면 null) */
  released_at: string | null;
  release_source: string | null;
  notified: number;
  read: number;
  /** 푸시 도착 = 이 안내에 `status='sent'` 발송 기록이 1건 이상 있는 회원 수(감사 C-1) */
  push_ok: number;
  first_at: string;
  last_at: string;
};

export type AppReleaseGroupNote = "legacy_no_version" | "no_release_record" | null;

export function appReleaseGroupNote(
  g: Pick<AppReleaseHistoryGroup, "version_code" | "version_name" | "has_release_record">
): AppReleaseGroupNote {
  if (g.version_code == null && !g.version_name) return "legacy_no_version";
  if (!g.has_release_record) return "no_release_record";
  return null;
}

/**
 * 묶음 키 — 버전 번호가 있으면 번호(Android), 없으면 버전 이름(iOS), 둘 다 없으면 플랫폼만.
 * 발송 쪽 출시 단위(`releaseNotifyIdentity`: Android 번호 · iOS 이름)와 같다 (2단계 · iOS 가 한 줄로 합쳐지던 것).
 */
export const appReleaseGroupKey = (
  platform: string | null | undefined,
  code: number | null,
  name?: string | null
) => {
  const p = String(platform ?? "");
  if (code != null) return `${p}|c:${code}`;
  const n = typeof name === "string" ? name.trim() : "";
  return n ? `${p}|n:${n}` : `${p}|`;
};

export function parseVersionCode(raw: string | number | null | undefined): number | null {
  if (raw == null || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/** 안내(회원마다 1건) → 플랫폼·버전 번호별 묶음. 안내가 없는 출시 기록은 보낸 알림이 아니라 넣지 않는다. */
export function groupAppReleaseNotices(
  notices: readonly AppReleaseNoticeLite[],
  releases: readonly AppReleaseRecordLite[]
): AppReleaseHistoryGroup[] {
  // 출시 기록 — 번호가 있으면 번호로, 번호 없는 기록(iOS)은 이름으로 찾는다.
  const recorded = new Map<string, AppReleaseRecordLite>();
  for (const r of releases) {
    if (r.version_code != null) recorded.set(appReleaseGroupKey(r.platform, r.version_code), r);
    if (r.version_name) {
      const byName = appReleaseGroupKey(r.platform, null, r.version_name);
      if (!recorded.has(byName)) recorded.set(byName, r);
    }
  }
  const groups = new Map<string, AppReleaseHistoryGroup>();
  const sorted = [...notices].sort((a, b) => a.created_at.localeCompare(b.created_at));
  for (const n of sorted) {
    const code = parseVersionCode(n.version_code);
    const platform = String(n.platform ?? "");
    const version = String(n.version ?? "").trim();
    const name = code == null && version ? version : null;
    const k = appReleaseGroupKey(platform, code, name);
    const rec = code != null || name ? recorded.get(k) : undefined;
    const g =
      groups.get(k) ??
      ({
        platform,
        version_code: code,
        version_name: name,
        version_first: version,
        version_last: version,
        has_release_record: Boolean(rec),
        released_at: rec?.released_at ?? null,
        release_source: rec?.source ?? null,
        notified: 0,
        read: 0,
        push_ok: 0,
        first_at: n.created_at,
        last_at: n.created_at,
      } satisfies AppReleaseHistoryGroup);
    g.notified += 1;
    if (n.read_at) g.read += 1;
    if (n.delivery_statuses.includes("sent")) g.push_ok += 1;
    if (version) g.version_last = version;
    if (!g.version_first) g.version_first = version;
    g.last_at = n.created_at;
    groups.set(k, g);
  }
  return [...groups.values()];
}

/* ---------------------------------- 매장 공지 · 시험 푸시 ---------------------------------- */

export type OwnerNoticeHistoryHead = {
  notice_id: string;
  first_at: string;
  /** 마지막 발송 결과 (매장 공지 화면 「알림 발송 결과」와 같은 기준) */
  last_at: string;
  recipients: number;
  sent: number;
  failed: number;
  audience: string | null;
  /**
   * 실제 알림 행 기준 숫자 (2단계 — 감사 기록 숫자만 보던 것). 받은 회원 = 알림 행이 있는 사장님 수(중복 없이) ·
   * 읽음 = 읽은 사장님 · 푸시 = `status='sent'` 기록이 1건 이상인 사장님. 알림 행이 없으면 null.
   */
  delivered: { received: number; read: number; push_ok: number } | null;
  /** 감사 기록이 없고 알림 행만 있는 공지 (감사 기록 쓰기가 실패한 발송도 내역에서 빠지지 않게) */
  audit_missing: boolean;
};

/** 매장 공지로 나간 알림 행 1건 (`dedupe_key = admin:owner_announcement:<공지>:<사장님>`) */
export type OwnerNoticeEventLite = {
  notice_id: string;
  user_id: string;
  created_at: string;
  read_at: string | null;
  delivery_statuses: readonly string[];
};

/** 감사 기록 줄 + 실제 알림 행 숫자를 공지별로 합친다. 알림 행만 있는 공지도 줄을 만든다. */
export function mergeOwnerNoticeDeliveries(
  heads: readonly OwnerNoticeHistoryHead[],
  events: readonly OwnerNoticeEventLite[]
): OwnerNoticeHistoryHead[] {
  type Acc = { users: Set<string>; read: Set<string>; push: Set<string>; first: string; last: string };
  const byNotice = new Map<string, Acc>();
  for (const e of events) {
    if (!e.notice_id) continue;
    const a = byNotice.get(e.notice_id) ?? { users: new Set(), read: new Set(), push: new Set(), first: e.created_at, last: e.created_at };
    a.users.add(e.user_id);
    if (e.read_at) a.read.add(e.user_id);
    if (e.delivery_statuses.includes("sent")) a.push.add(e.user_id);
    if (e.created_at < a.first) a.first = e.created_at;
    if (e.created_at > a.last) a.last = e.created_at;
    byNotice.set(e.notice_id, a);
  }
  const delivered = (a: Acc | undefined) => (a ? { received: a.users.size, read: a.read.size, push_ok: a.push.size } : null);
  const out: OwnerNoticeHistoryHead[] = heads.map((h) => ({ ...h, delivered: delivered(byNotice.get(h.notice_id)) }));
  const seen = new Set(heads.map((h) => h.notice_id));
  for (const [id, a] of byNotice) {
    if (seen.has(id)) continue;
    out.push({
      notice_id: id,
      first_at: a.first,
      last_at: a.last,
      recipients: a.users.size,
      sent: a.users.size,
      failed: 0,
      audience: null,
      delivered: delivered(a),
      audit_missing: true,
    });
  }
  return out;
}

export type OwnerNotifyAuditLite = { target_id: string; created_at: string; after_json: unknown };

/** 감사 기록(`app_notice.notify_store_owners`) → 공지별 한 줄. 숫자 = 마지막 발송, 첫 발송 = 첫 기록. */
export function groupOwnerNoticeAudits(rows: readonly OwnerNotifyAuditLite[]): OwnerNoticeHistoryHead[] {
  const out = new Map<string, OwnerNoticeHistoryHead>();
  const sorted = [...rows].sort((a, b) => a.created_at.localeCompare(b.created_at));
  for (const r of sorted) {
    const a = r.after_json && typeof r.after_json === "object" ? (r.after_json as Record<string, unknown>) : null;
    if (!a) continue;
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
    const recipients = num(a.recipients);
    const sent = num(a.sent);
    const failed = num(a.failed);
    if (recipients == null || sent == null || failed == null) continue;
    const id = String(r.target_id);
    const prev = out.get(id);
    out.set(id, {
      notice_id: id,
      first_at: prev?.first_at ?? r.created_at,
      last_at: r.created_at,
      recipients,
      sent,
      failed,
      audience: typeof a.audience === "string" ? a.audience : prev?.audience ?? null,
      delivered: null,
      audit_missing: false,
    });
  }
  return [...out.values()];
}

export type TestPushHistoryHead = {
  event_id: string;
  user_id: string;
  title: string | null;
  body: string | null;
  created_at: string;
  read_at: string | null;
  push_sent: number;
  push_failed: number;
};

/* ---------------------------------- 합치기 · 페이지 ---------------------------------- */

export function sortHistoryHeads<T extends { sort_at: string; key: string }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => b.sort_at.localeCompare(a.sort_at) || a.key.localeCompare(b.key));
}

export function historyCounts(rows: readonly { source: HistorySource }[]): Record<HistorySource, number> {
  const c = Object.fromEntries(HISTORY_SOURCES.map((s) => [s, 0])) as Record<HistorySource, number>;
  for (const r of rows) c[r.source] += 1;
  return c;
}

export function pageHistoryHeads<T extends { source: HistorySource; sort_at: string; key: string }>(
  rows: readonly T[],
  q: HistoryQuery
): { total: number; page: number; items: T[] } {
  const filtered = sortHistoryHeads(q.source === "all" ? rows : rows.filter((r) => r.source === q.source));
  const pages = Math.max(1, Math.ceil(filtered.length / q.pageSize));
  const page = Math.min(q.page, pages);
  const from = (page - 1) * q.pageSize;
  return { total: filtered.length, page, items: filtered.slice(from, from + q.pageSize) };
}

/* ---------------------------------- 응답 줄 ---------------------------------- */

export type HistoryResultLink =
  | { kind: "href"; href: string }
  | { kind: "app_release_recipients"; platform: string; version_code: number | null; version_name: string | null };

/** 화면 줄 — 문구는 코드 값(화면이 카탈로그로 바꾼다). 숫자 null = 「—」(기록 없음·셀 수 없음). */
export type HistoryRow = {
  key: string;
  source: HistorySource;
  first_at: string;
  title: string;
  /** 회색 보조줄 */
  sub:
    | { kind: "text"; text: string }
    | { kind: "event_channels"; channels: Array<"push" | "bell"> }
    | { kind: "app_release"; note: AppReleaseGroupNote }
    | { kind: "owner_notice"; recipients: number; failed: number; deleted: boolean }
    | { kind: "test_push"; failed: number }
    | null;
  /** 받는 사람 — 캠페인 target_type · 앱 업데이트 old_version · 매장 공지 audience · 시험 푸시 member(이름) */
  audience: { kind: "target_type"; value: string } | { kind: "old_version" } | { kind: "owner_audience"; value: string | null } | { kind: "member"; name: string | null; user_id: string };
  received: number | null;
  read: number | null;
  push_ok: number | null;
  /** 앱 업데이트 줄 이름에 쓰는 값 */
  app_release?: {
    platform: string;
    version_code: number | null;
    version_name: string | null;
    version_first: string;
    version_last: string;
    released_at: string | null;
    release_source: string | null;
  };
  link: HistoryResultLink;
};

export function appReleaseTitle(g: {
  platform: string;
  version_code: number | null;
  version_name?: string | null;
  version_first: string;
  version_last: string;
}): string {
  const platform = g.platform === "ios" ? "iOS" : g.platform === "android" ? "Android" : g.platform || "—";
  // 번호 줄 = 「1.2.5 (24)」 · 이름 줄(iOS) = 「1.3.1」 · 둘 다 없는 옛 기록만 범위 표시
  const range =
    g.version_code == null && !g.version_name && g.version_first && g.version_last && g.version_first !== g.version_last
      ? `${g.version_first} ~ ${g.version_last}`
      : g.version_name || g.version_last || g.version_first;
  const code = g.version_code != null ? ` (${g.version_code})` : "";
  return `DIBAY ${range}${code}`.replace(/\s+/g, " ").trim() + ` · ${platform}`;
}
