/**
 * 채팅 대시보드 (`/admin/messenger`) — 지표는 `lib/admin/metrics/chat-metrics.ts` 단일 정의에서 읽는다 (설계 §6).
 * 전체 관제 Action Center 채팅 카드와 같은 지표 id·같은 처리 대기 레지스트리 값을 쓴다.
 * 값 확인 불가 = null (「확인 불가」, 0 표시 금지). 모든 지표는 같은 조건의 목록으로 이동한다.
 *
 * 방 수는 모두 CM `community_messenger_rooms.chat_domain` 기준 (거래 = chat_domain=trade, 레거시 product_chats 아님).
 * 구역: 지금 처리할 일(action) · 현재 상태(state: 방) · 도메인 상태(health: 통화 7일 + storage: 90일 미사용) ·
 * 문제(risk: 최근 24시간 푸시·통화 실패, 수신 대기 정체).
 * 읽기 전용 — 쓰기 없음.
 * telRING SSOT (Owner 2026-12-02): 신고 카드 1장(유형별 보조 줄) · 상담 카드 「답변하기」 · 현재 상태 표 1개 · 최근 활동 = 참여자 이름 ·
 * 빠른 관리 이름 = 메뉴 이름.
 */
import { getSupabaseServer } from "@/lib/chat/supabase-server";
import { adminChatLabel } from "@/lib/admin/status-labels/chat-status-labels";
import { adminChatRoomDetailHref } from "@/lib/admin/chat-admin/admin-chat-links";
import {
  buildAdminPrelaunchResetHref,
  DOMAIN_RESET_SCOPE_PRESETS,
} from "@/lib/admin/prelaunch-reset/domain-reset-entry";
import {
  CHAT_CALL_LIST_PATH,
  CHAT_METRIC_DEFINITIONS,
  CHAT_REPORT_QUEUE_PATH,
  CHAT_ROOM_LIST_BASE,
  getChatMetricDefinition,
  type ChatMetricDefinition,
  type ChatMetricId,
  type ChatMetricSection,
  type ChatMetricValue,
} from "@/lib/admin/metrics/chat-metrics";
import { loadChatMetrics } from "@/lib/admin/metrics/load-chat-metrics";
import type {
  AdminDomainActionItem,
  AdminDomainDashboardModel,
  AdminDomainMetric,
  AdminDomainStateMatrix,
} from "@/lib/admin/domain-dashboard/types";
import { translate, type MessageKey } from "@/lib/i18n/messages";
import { listAdminChatRoomsPaged } from "@/lib/admin-community-messenger/list-admin-rooms-paged";
import { parseAdminChatRoomListQuery } from "@/lib/admin/chat-admin/admin-chat-list-url-state";
import { listChatReportQueue } from "@/lib/admin-chat-reports/list-chat-report-queue";
import { parseChatReportQueueQuery } from "@/lib/admin/chat-admin/admin-chat-report-queue-model";
import { catalogPair } from "@/lib/i18n/catalog-pair";
import { DIBAY_SERVICE_BRAND as B } from "@/lib/brand/dibay-service-brand";
import { internalErrorCode } from "@/lib/security/internal-error-code";

function sectionDefs(...sections: ChatMetricSection[]): ChatMetricDefinition[] {
  return CHAT_METRIC_DEFINITIONS.filter((d) => sections.includes(d.section));
}

function valueOf(values: ReadonlyMap<ChatMetricId, ChatMetricValue>, id: ChatMetricId): ChatMetricValue {
  return values.get(id) ?? { id, value: null, href: "", forbidden: false };
}

function sourceLabel(def: ChatMetricDefinition): string {
  const src =
    def.source.kind === "queue"
      ? `admin_action_queue.${def.source.categories.join("+")}`
      : def.source.description;
  return `metric:${def.id}|${src}|list:${def.listFilter}`;
}

function toActionItems(
  defs: ChatMetricDefinition[],
  values: ReadonlyMap<ChatMetricId, ChatMetricValue>
): AdminDomainActionItem[] {
  return defs
    .map((def) => ({ def, v: valueOf(values, def.id) }))
    .filter(({ v, def }) => !v.forbidden && (v.value === null || v.value > 0 || def.showWhenZero))
    .map(({ def, v }) => ({
      id: def.id,
      labelKo: def.labelKo,
      labelEn: def.labelEn,
      count: v.value,
      href: v.href || def.href,
      source: sourceLabel(def),
      owner: def.source.kind === "queue" ? def.source.categories.join("+") : "chat_metrics",
    }));
}

function toMetrics(
  defs: ChatMetricDefinition[],
  values: ReadonlyMap<ChatMetricId, ChatMetricValue>
): AdminDomainMetric[] {
  return defs
    .map((def) => ({ def, v: valueOf(values, def.id) }))
    .filter(({ v }) => !v.forbidden)
    .map(({ def, v }) => ({
      id: def.id,
      labelKo: def.labelKo,
      labelEn: def.labelEn,
      value: v.value,
      href: v.href || def.href,
      source: sourceLabel(def),
    }));
}

/** telRING SSOT: 신고 카드 1장 — 저장 표 3개(앱 채팅방·옛 거래 채팅·거래 신고)를 합치고 유형별 수를 보조 줄로 (설계 §3-1). */
async function buildReportAction(
  values: ReadonlyMap<ChatMetricId, ChatMetricValue>,
  sectionErrors: string[]
): Promise<AdminDomainActionItem | null> {
  const ids: ChatMetricId[] = ["chat.reports_open.messenger", "chat.reports_open.trade_chat", "chat.reports_open.trade_report"];
  const vals = ids.map((id) => valueOf(values, id)).filter((v) => !v.forbidden);
  if (vals.length === 0) return null;
  const count = vals.some((v) => v.value == null) ? null : vals.reduce((sum, v) => sum + (v.value ?? 0), 0);
  let sub: { ko: string; en: string } | null = null;
  if (count === 0) {
    sub = {
      ko: translate("ko", "admin_telring_dash_reports_by_domain", { general: 0, group: 0, trade: 0, order: 0 }),
      en: translate("en", "admin_telring_dash_reports_by_domain", { general: 0, group: 0, trade: 0, order: 0 }),
    };
  } else if (count != null && count > 0) {
    try {
      const totals = await Promise.all(
        (["general_direct", "group", "trade", "store_order"] as const).map(async (domain) => {
          const q = parseChatReportQueueQuery(new URLSearchParams({ status: "open", domain }));
          const page = await listChatReportQueue(q, { limit: 1, offset: 0 }, { totalOnly: true });
          return page.total;
        })
      );
      const vars = { general: totals[0], group: totals[1], trade: totals[2], order: totals[3] };
      sub = {
        ko: translate("ko", "admin_telring_dash_reports_by_domain", vars),
        en: translate("en", "admin_telring_dash_reports_by_domain", vars),
      };
    } catch (e) {
      sectionErrors.push(`messenger_reports_by_domain:${internalErrorCode("load_failed", "[load-messenger-domain-dashboard]", e)}`);
    }
  }
  return {
    id: "chat.reports_open",
    labelKo: catalogPair("admin_telring_dash_reports_title").ko,
    labelEn: catalogPair("admin_telring_dash_reports_title").en,
    count,
    href: `${CHAT_REPORT_QUEUE_PATH}?status=open`,
    source: "metric:chat.reports_open.*|admin_action_queue.messenger_actionable+chat_reports+reports|list:coordinated",
    owner: "chat_reports",
    ...(sub ? { subKo: sub.ko, subEn: sub.en } : {}),
  };
}

const STATE_DOMAINS = ["general_direct", "group", "trade", "store_order"] as const;

/** telRING SSOT: 현재 상태 표 — 유형 × (최근 7일 활동 · 보관 · 정지 · 90일 이상 미사용 · 전체), 모두 삭제된 방 제외. */
async function buildStateMatrix(
  sbAny: any,
  values: ReadonlyMap<ChatMetricId, ChatMetricValue>,
  sectionErrors: string[]
): Promise<AdminDomainStateMatrix> {
  /** 삭제된 그룹 수도 유형별 전체 수와 동시에 (최종 감사 B6 — 예전엔 4개를 기다린 뒤 따로) */
  const deletedGroupPromise: Promise<number | null> = (async () => {
    try {
      const { count } = await sbAny
        .from("community_messenger_rooms")
        .select("id", { count: "exact", head: true })
        .eq("chat_domain", "group")
        .not("deleted_at", "is", null);
      return typeof count === "number" ? count : null;
    } catch {
      return null;
    }
  })();
  const totals = await Promise.all(
    STATE_DOMAINS.map(async (domain) => {
      try {
        const { count, error } = await sbAny
          .from("community_messenger_rooms")
          .select("id", { count: "exact", head: true })
          .eq("chat_domain", domain)
          .is("deleted_at", null);
        if (error) throw new Error(error.message);
        return typeof count === "number" ? count : null;
      } catch (e) {
        sectionErrors.push(`messenger_room_total:${domain}:${internalErrorCode("load_failed", "[load-messenger-domain-dashboard]", e)}`);
        return null;
      }
    })
  );
  const deletedGroup = await deletedGroupPromise;
  const cell = (id: ChatMetricId) => {
    const v = valueOf(values, id);
    return { value: v.forbidden ? null : v.value, href: v.href || getChatMetricDefinition(id).href };
  };
  return {
    noteKo: catalogPair("admin_telring_dash_state_note").ko,
    noteEn: catalogPair("admin_telring_dash_state_note").en,
    columns: [
      { id: "active_7d", ...pairOf("admin_active_last_7_days") },
      { id: "archived", ...pairOf("admin_telring_status_archived") },
      { id: "blocked", ...pairOf("admin_suspended_2") },
      { id: "idle_90d", ...pairOf("admin_telring_dash_col_idle") },
      { id: "total", ...pairOf("admin_telring_dash_col_total") },
    ],
    rows: STATE_DOMAINS.map((domain, i) => ({
      id: domain,
      labelKo: adminChatLabel("chat_domain", domain, true).label,
      labelEn: adminChatLabel("chat_domain", domain, false).label,
      cells: [
        cell(`chat.rooms.${domain}.active_7d` as ChatMetricId),
        cell(`chat.rooms.${domain}.archived` as ChatMetricId),
        cell(`chat.rooms.${domain}.blocked` as ChatMetricId),
        cell(`chat.rooms_idle_90d.${domain}` as ChatMetricId),
        {
          value: totals[i],
          href: CHAT_ROOM_LIST_BASE[domain],
          ...(domain === "group" && deletedGroup
            ? {
                noteKo: translate("ko", "admin_telring_dash_deleted_note", { count: deletedGroup }),
                noteEn: translate("en", "admin_telring_dash_deleted_note", { count: deletedGroup }),
              }
            : {}),
        },
      ],
    })),
  };
}

function pairOf(key: MessageKey): { labelKo: string; labelEn: string } {
  const p = catalogPair(key);
  return { labelKo: p.ko, labelEn: p.en };
}

export async function loadMessengerDomainDashboard(): Promise<AdminDomainDashboardModel> {
  const sb = getSupabaseServer();
  const sbAny = sb as any;
  /** 최종 감사 B6: 지표와 최근 활동은 서로 무관 — 동시에 (예전: 지표 → 최근 활동 → 신고 → 상태 표 4단계 차례) */
  const recentPagePromise = listAdminChatRoomsPaged(parseAdminChatRoomListQuery(new URLSearchParams()), 8, { offset: 0 }).then(
    (page) => ({ ok: true as const, page }),
    (e: unknown) => ({ ok: false as const, error: e })
  );
  const { values, sectionErrors } = await loadChatMetrics(sb);

  // 최근 활동 — 채팅방 목록과 같은 이름 규칙(1:1·거래·주문 = 참여자 이름) · 삭제된 방 제외 (설계 §3-1 결함: 8줄 모두 「일반 1:1 · 정상」)
  const recent: AdminDomainDashboardModel["recent"] = [];
  try {
    const recentRes = await recentPagePromise;
    if (!recentRes.ok) throw recentRes.error;
    const page = recentRes.page;
    for (const row of page.rows) {
      const domainKo = adminChatLabel("chat_domain", row.chatDomain, true).label;
      const domainEn = adminChatLabel("chat_domain", row.chatDomain, false).label;
      const statusKo = adminChatLabel("room_status", row.roomStatus, true).label;
      const statusEn = adminChatLabel("room_status", row.roomStatus, false).label;
      recent.push({
        id: row.id,
        title: row.title || row.id,
        metaKo: `${domainKo} · ${statusKo}`,
        metaEn: `${domainEn} · ${statusEn}`,
        // 설계 §3-1: 최근 활동 → 방 상세 (목록 검색 아님)
        href: adminChatRoomDetailHref(row.id, "/admin/messenger"),
        at: row.lastMessageAt || null,
      });
    }
  } catch (e) {
    sectionErrors.push(`messenger_recent:${internalErrorCode("load_failed", "[load-messenger-domain-dashboard]", e)}`);
  }

  /** 신고 카드·상태 표도 동시에 */
  const [reportAction, stateMatrix] = await Promise.all([
    buildReportAction(values, sectionErrors),
    buildStateMatrix(sbAny, values, sectionErrors),
  ]);
  const supportAction = toActionItems(
    CHAT_METRIC_DEFINITIONS.filter((d) => d.id === "chat.support_waiting_admin"),
    values
  ).map((a) => ({
    ...a,
    ctaKo: catalogPair("admin_telring_dash_support_cta").ko,
    ctaEn: catalogPair("admin_telring_dash_support_cta").en,
  }));

  return {
    domain: "messenger",
    titleKo: catalogPair("admin_s7_ops_domain_dash_title", { brand: B.LETARING }).ko,
    titleEn: catalogPair("admin_s7_ops_domain_dash_title", { brand: B.LETARING }).en,
    descriptionKo: catalogPair("admin_domain_dashboard_messenger_description").ko,
    descriptionEn: catalogPair("admin_domain_dashboard_messenger_description").en,
    // 지표 원값은 그대로 (전체 현황 G-04 계약: 같은 id·같은 값·같은 href) — 화면은 `stateMatrix` 표로 그린다
    currentState: toMetrics(sectionDefs("state", "storage"), values),
    stateMatrix,
    actionRequired: [...(reportAction ? [reportAction] : []), ...supportAction],
    domainHealth: toMetrics(sectionDefs("health"), values),
    // 신고 카드 1장의 구성 지표 원값 (G-04 계약 — 저장 표별 값·주소)
    metricValues: (["chat.reports_open.messenger", "chat.reports_open.trade_chat", "chat.reports_open.trade_report"] as ChatMetricId[]).map(
      (id) => {
        const def = getChatMetricDefinition(id);
        const v = valueOf(values, id);
        return {
          id,
          section: def.section,
          labelKey: "admin_telring_dash_reports_title",
          labelKo: def.labelKo,
          labelEn: def.labelEn,
          value: v.value,
          href: v.href || def.href,
          forbidden: v.forbidden,
          showWhenZero: def.showWhenZero,
        };
      }
    ),
    issues: toActionItems(sectionDefs("risk"), values),
    actionCta: catalogPair("admin_handle"),
    issuesCta: catalogPair("admin_view_records"),
    // 빠른 관리 = 메뉴와 같은 이름·같은 주소 (설계 §6-1)
    primaryEntries: [
      { id: "reported", ...entryPair("admin_menu_chat_report_queue"), href: CHAT_REPORT_QUEUE_PATH, frequency: "DAILY_CRITICAL" },
      { id: "restrictions", ...entryPair("admin_menu_chat_restrictions"), href: "/admin/chats/restrictions", frequency: "FREQUENT" },
      { id: "all", ...entryPair("admin_telring_entry_all"), href: "/admin/chats", frequency: "FREQUENT" },
      { id: "general", ...entryPair("admin_menu_chat_rooms_general"), href: CHAT_ROOM_LIST_BASE.general_direct, frequency: "FREQUENT" },
      { id: "group", ...entryPair("admin_menu_chat_rooms_group"), href: CHAT_ROOM_LIST_BASE.group, frequency: "FREQUENT" },
      // 거래 채팅방 = 마켓 › 거래 채팅방 한 곳 (마켓 v2 M-1 · Owner 「권장안으로 진행」 2026-12-02)
      { id: "trade", ...entryPair("admin_menu_chat_trade"), href: "/admin/chats/trade", frequency: "FREQUENT" },
      { id: "order", ...entryPair("admin_menu_chat_rooms_store_order"), href: CHAT_ROOM_LIST_BASE.store_order, frequency: "FREQUENT" },
      { id: "calls", ...entryPair("admin_menu_chat_call_records"), href: CHAT_CALL_LIST_PATH, frequency: "OCCASIONAL" },
      {
        // 프로세스 메모리 지표 — 대시보드 근거로 쓰지 않는다 (설계 C-12). 진입만 유지.
        id: "perf",
        ...entryPair("admin_menu_chat_messenger_performance"),
        href: "/admin/chats/messenger-performance",
        frequency: "OCCASIONAL",
      },
    ],
    contextEntries: [
      {
        id: "support",
        ...entryPair("admin_s7_ops_entry_support"),
        href: "/admin/support?tab=ACTIONABLE",
        frequency: "DAILY_CRITICAL",
      },
      {
        id: "action_center",
        ...entryPair("admin_s7_ops_entry_action_center"),
        href: "/admin#action-center",
        frequency: "DAILY_CRITICAL",
      },
      { id: "contacts", ...entryPair("admin_menu_messenger_contacts"), href: "/admin/messenger/contacts", frequency: "CONFIGURATION" },
      {
        id: "push_devices",
        ...entryPair("admin_s7_ops_entry_push_devices"),
        href: "/admin/push-devices",
        frequency: "OCCASIONAL",
      },
      {
        id: "notifications",
        ...entryPair("admin_s7_ops_entry_notifications"),
        href: "/admin/notifications",
        frequency: "OCCASIONAL",
      },
      {
        id: "reset",
        ...entryPair("admin_s7_ops_entry_reset_chat"),
        href: buildAdminPrelaunchResetHref(DOMAIN_RESET_SCOPE_PRESETS.chat),
        frequency: "CONFIGURATION",
      },
    ],
    recent,
    sectionErrors,
  };
}

function entryPair(key: MessageKey): { labelKo: string; labelEn: string } {
  return pairOf(key);
}
