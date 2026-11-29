/**
 * D4 매시 이상 감시 — 판정(순수 함수).
 * 설계: docs/audit/supabase-request-surge-2026-11-18/structural-analysis-and-design-2026-11-26.md §5 D4 (Owner 「순서 승인」 2026-11-26)
 *
 * 왜: 하루 1번·요청당 비용만 보는 예산 감시는 「요청 수만 늘어나는 반복」(11-26 iPhone 실시간 재가입 → 방 HTTP 따라잡기)을
 * 잡지 못했고 감지까지 15~40시간 걸렸다. 여기서는 직전 1시간을 본다.
 *
 * 기준값 근거(운영 11-19~11-26 실측, 같은 설계서 부록):
 * - 실시간 재시도: 평상시 플랫폼별 시간당 재시도 최대 128(11-23 07 iOS), 대부분 30~110.
 *   폭주 = 11-23 06 iOS 594 · 11-26 09~12 iOS 521~706 (가입 성공 0~61).
 * - 한 방 몰림: 11-26 방 1개 메시지 GET 30분 112~173(시간당 약 230~330). 다른 날 하루 1위 방은 하루 225~396.
 */

/** 직전 1시간 한 플랫폼 재시도 이 수 이상이면 경보 */
export const RT_RETRY_STORM_MIN_PER_HOUR = 200;
/** 그리고 재시도 ÷ 가입 성공 이 배수 이상 (성공 0 이면 성공 1 로 본다) */
export const RT_RETRY_STORM_MIN_RATIO = 3;
/** 직전 1시간 한 자원(방 경로) 요청 이 수 이상이면 경보 — 30초에 1번꼴이 1시간 계속 */
export const HOT_RESOURCE_MIN_PER_HOUR = 120;

/**
 * 한 자원 몰림 감시 대상 라우트. 통화 세션 조회(`calls/sessions/[sessionId]`)는 통화 중 폴링이 Owner 결정(R3·E7)으로
 * 유지되는 정상 동작이라 넣지 않는다(통화 규정 — 바꾸려면 통화 분석서 먼저).
 */
export const HOT_RESOURCE_ROUTES = [
  "/api/community-messenger/rooms/[roomId]/messages",
  "/api/community-messenger/rooms/[roomId]/bootstrap",
  "/api/community-messenger/rooms/[roomId]",
] as const;

export type RealtimeSubscriptionRow = { platform: string; metric: string; event_count: number };

export type RealtimeRetryStorm = {
  kind: "realtime_retry_storm";
  platform: string;
  retries: number;
  subscribed: number;
};

export type HotResource = { kind: "hot_resource"; path: string; requests: number };

/**
 * 관리자 화면 켜 둔 창 반복(2026-11-29 Owner 「매시간 감시 추가도 진행해라」).
 * 11-29 11~12시 PHT 대시보드 창 2개가 1분마다 다시 불러 요청 108번에 Supabase 6,444번 — 하루 감시는 요청당 비용만 봐서 못 잡았다.
 * 출처 = 서버 호출 계수기 `server.supabase_route`(토큰 불필요). 계수기는 인스턴스 정지 때 일부를 잃어 실제보다 적게 센다
 * (11-29 03시 UTC 대시보드: 계수기 요청 75 · Vercel 103). 기준값은 계수기 값으로 정했다.
 *
 * 운영 실측(계수기, 11-28 14시~11-29 12시 UTC):
 * - 대시보드 급증 03시 UTC 요청 75 · 호출 4,325. 고친 뒤 창 1개 사용 11시 UTC 요청 34 · 호출 1,415(요청당 41.6).
 *   창 1개를 1시간 내내 보면 요청 60 · 호출 약 2,500 → 이보다 위만 경보.
 * - 관리자 종 최대 16시 UTC 요청 90 · 호출 365(Vercel 138). 창 1개가 보이는 동안 시간당 48번.
 */
export const ADMIN_ROUTE_SURGE_LIMITS = {
  "api.admin.dashboard.overview": { requests: 70, calls: 3000 },
  "api.admin.admin-bell": { requests: 120, calls: 500 },
} as const satisfies Record<string, { requests: number; calls: number }>;

export type AdminRouteMetric = keyof typeof ADMIN_ROUTE_SURGE_LIMITS;

export const ADMIN_ROUTE_METRICS = Object.keys(ADMIN_ROUTE_SURGE_LIMITS) as AdminRouteMetric[];

export type AdminRouteSurge = {
  kind: "admin_route_surge";
  metric: AdminRouteMetric;
  requests: number;
  calls: number;
};

export type HourlyAnomaly = RealtimeRetryStorm | HotResource | AdminRouteSurge;

/** 계수기 행(metric·호출 event_count·요청 value_count)을 라우트별로 더해 상한(요청 또는 호출) 넘은 것 */
export function evaluateAdminRouteSurges(
  rows: Array<{ metric: string; event_count: number; value_count: number }>,
): AdminRouteSurge[] {
  const by = new Map<AdminRouteMetric, { requests: number; calls: number }>();
  for (const r of rows) {
    if (!Object.hasOwn(ADMIN_ROUTE_SURGE_LIMITS, r.metric)) continue;
    const m = r.metric as AdminRouteMetric;
    const cur = by.get(m) ?? { requests: 0, calls: 0 };
    cur.calls += Math.max(0, Number(r.event_count) || 0);
    cur.requests += Math.max(0, Number(r.value_count) || 0);
    by.set(m, cur);
  }
  const out: AdminRouteSurge[] = [];
  for (const [metric, v] of by) {
    const lim = ADMIN_ROUTE_SURGE_LIMITS[metric];
    if (v.requests < lim.requests && v.calls < lim.calls) continue;
    out.push({ kind: "admin_route_surge", metric, ...v });
  }
  return out.sort((a, b) => b.calls - a.calls);
}

/** `realtime.subscription` 행(metric = `channel_subscribe.<scope>.<status>.<phase>`) → 플랫폼별 재시도·성공 */
export function evaluateRealtimeRetryStorms(rows: RealtimeSubscriptionRow[]): RealtimeRetryStorm[] {
  const by = new Map<string, { retries: number; subscribed: number }>();
  for (const r of rows) {
    const platform = (r.platform || "unknown").trim() || "unknown";
    const n = Math.max(0, Number(r.event_count) || 0);
    const cur = by.get(platform) ?? { retries: 0, subscribed: 0 };
    if (r.metric.endsWith(".retry")) cur.retries += n;
    else if (r.metric.includes(".subscribed.")) cur.subscribed += n;
    by.set(platform, cur);
  }
  const out: RealtimeRetryStorm[] = [];
  for (const [platform, v] of by) {
    if (v.retries < RT_RETRY_STORM_MIN_PER_HOUR) continue;
    if (v.retries < RT_RETRY_STORM_MIN_RATIO * Math.max(1, v.subscribed)) continue;
    out.push({ kind: "realtime_retry_storm", platform, retries: v.retries, subscribed: v.subscribed });
  }
  return out.sort((a, b) => b.retries - a.retries);
}

/** 경로별 요청 수 → 상한 넘은 자원(방 id 가 들어간 실제 경로) */
export function evaluateHotResources(rows: Array<{ path: string; requests: number }>): HotResource[] {
  return rows
    .filter((r) => r.path && Number.isFinite(r.requests) && r.requests >= HOT_RESOURCE_MIN_PER_HOUR)
    .map((r) => ({ kind: "hot_resource" as const, path: r.path, requests: r.requests }))
    .sort((a, b) => b.requests - a.requests);
}

export function summarizeAnomaly(a: HourlyAnomaly): string {
  if (a.kind === "realtime_retry_storm") return `rt_retry ${a.platform} ${a.retries}/ok ${a.subscribed}`;
  if (a.kind === "admin_route_surge") return `admin ${a.metric} ${a.requests}req/${a.calls}calls`;
  return `hot ${a.path} ${a.requests}/h`;
}

/** 같은 이상은 PHT 날짜·대상별 하루 1번만 알린다(폭주가 몇 시간 이어져도 알림 1건) */
export function anomalyDedupeKey(a: HourlyAnomaly, nowMs: number): string {
  const day = new Date(nowMs + 8 * 60 * 60_000).toISOString().slice(0, 10);
  if (a.kind === "realtime_retry_storm") return `hourly_anomaly:rt_retry:${a.platform}:${day}`;
  if (a.kind === "admin_route_surge") return `hourly_anomaly:admin_route:${a.metric}:${day}`;
  return `hourly_anomaly:hot:${a.path}:${day}`;
}

/** 직전 완결 1시간(UTC 시 경계) */
export function previousHourWindow(nowMs: number): { start: number; end: number } {
  const HOUR = 60 * 60_000;
  const end = Math.floor(nowMs / HOUR) * HOUR;
  return { start: end - HOUR, end };
}
