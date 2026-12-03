"use client";

/**
 * AdminOpsRealtimeBridge (P0-A/P0-B)
 *
 * Mounted once from AdminPlatformShell — NOT page-local.
 * Owner of Admin ops RT wake-up + sound ingest + awareness CTA for:
 *   - point_charge_requests (member)
 *   - store_point_charge_requests (owner)
 *   - member_admin_note_threads (Care inquiry, started_by=member)
 *   - platform_admin_inquiries (Owner → Admin)
 *   - feed_ad_requests
 *   - delivery_operation_alert_events
 *   - reports / store_reports / community_reports / stores (store apply)
 *
 * HARD LOCK:
 *   Badge digits come only from /api/admin/admin-bell (Action Queue).
 *   Sound must not invent badge counts.
 *   One INSERT → one ingestAdminOpsSound (canonical rowId dedupe · 관리자 전용 판정 — 감사 SD1~SD10 2026-12-03).
 *   Realtime channel = 관리자 담당 탭 1개만, 다른 탭은 BroadcastChannel 중계로 받는다(SD13).
 *   Future report/store-apply subscribe here — do not add page RT.
 */

import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { formatAdminNumber } from "@/lib/admin/ui-standard/admin-format";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { getSupabaseClient } from "@/lib/supabase/client";
import { messengerPrivateBroadcastChannelOptions } from "@/lib/community-messenger/realtime/private-broadcast-client";
import {
  adminInboxSummaryViewFromPayload,
  isAdminInboxSummaryDue,
  publishAdminInboxSummary,
} from "@/lib/admin/notifications/admin-inbox-summary-client";
import {
  syncSupabaseRealtimeAuthFromSession,
  waitForSupabaseRealtimeAuth,
} from "@/lib/supabase/wait-for-realtime-auth";
import { adminFetch } from "@/lib/admin/admin-fetch-client";
import {
  adminMemberPointChargeDetailHref,
  adminStorePointChargeFocusHref,
} from "@/lib/admin/admin-point-charge-deeplink";
import {
  resolveAdminMemberCareInquiryHref,
  resolveAdminPlatformInquiryHref,
} from "@/lib/admin/admin-inquiry-deeplink";
import {
  resolveAdminCommunityReportHref,
  resolveAdminStoreApplicationHref,
  resolveAdminStoreReportHref,
  resolveAdminTradeReportHref,
} from "@/lib/admin/admin-ops-deeplink";
import { shouldPlayAdminOpsSound } from "@/lib/admin/admin-ops-sound-decision";
import { supportAudienceLabel } from "@/lib/support/support-status-label";
import {
  allowAdminOpsSoundAfterPreference,
  preferencesFromAdminOpsStorageRow,
} from "@/lib/admin/admin-ops-sound-preference-gate";
import {
  ADMIN_OPS_SOUND_PREFERENCE_CHANGED,
  fetchAdminNotificationPreferencesRow,
} from "@/lib/notifications/fetch-admin-notification-preferences-client";
import { runSingleFlight } from "@/lib/http/run-single-flight";
import { KASAMA_NOTIFICATIONS_UPDATED } from "@/lib/notifications/notification-events";
import { traceAdminSound } from "@/lib/notifications/admin-notification-sound-trace";
import { ingestAdminOpsSound, runAsRelayedAdminOpsSignal } from "@/lib/admin/sound/admin-ops-sound-runtime";
import {
  isAdminOpsLeaderNow,
  subscribeAdminOpsLeader,
  yieldAdminOpsLeader,
} from "@/lib/admin/sound/admin-ops-sound-leader";
import {
  createOpsStatusTracker,
  openAdminOpsRelay,
  opsRowStatus,
} from "@/lib/admin/sound/admin-ops-realtime-relay";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { getCurrentUser } from "@/lib/auth/get-current-user";
import { ADMIN_ME_SNAPSHOT_READY_EVENT, fetchAdminMeSnapshot } from "@/lib/admin-auth/admin-me-context";
import {
  adminMeCanReceiveSupportRealtime,
  createAdminInboxRefreshScheduler,
  createAdminInboxRowStateCache,
  dispatchAdminSupportAlertCreated,
  shouldRefreshAdminInboxForNotificationChange,
  supportCaseIdFromAdminNotificationRow,
  createSupportCaseCountCache,
  dispatchAdminSupportCaseChange,
  dispatchAdminSupportMessageInsert,
  shouldRefreshSupportCountsForCaseUpdate,
} from "@/components/admin/support/admin-support-realtime";
import type { AdminActionQueueCategoryResult } from "@/lib/admin/admin-action-queue-registry";
import { ADMIN_QUEUE_CHANGED_EVENT } from "@/lib/admin/admin-queue-events";
import {
  ADMIN_BELL_POLL_CHECK_MS,
  ADMIN_BELL_POLL_MS,
  adminBellIsIdle,
  adminBellPollDue,
} from "@/lib/admin/admin-bell-poll-policy";
import {
  createAdminBellRealtimeThrottle,
  type AdminBellRealtimeThrottle,
} from "@/lib/admin/admin-bell-realtime-throttle";
import {
  createAdminBellLatestResponseGate,
  type AdminBellLatestResponseGate,
} from "@/lib/admin/admin-bell-latest-response";
import { subscribeAdminUserActivity } from "@/lib/admin/admin-user-activity";
import type { AdminNotificationPreferenceStorageRow } from "@/lib/notifications/policy/notification-preference-storage-normalizer";
import type { NormalizedNotificationPreferenceSnapshot } from "@/lib/notifications/policy/notification-preference-normalized-snapshot";

type AwarenessToast = {
  kind:
    | "member_point_charge"
    | "store_point_charge"
    | "feed_ad"
    | "support_case"
    | "member_care_inquiry"
    | "platform_inquiry"
    | "trade_report"
    | "community_report"
    | "store_report"
    | "store_application";
  requestId: string;
  label: string;
  href: string;
};

import {
  AdminStorePointPendingContext,
  useAdminStorePointPendingCount,
  useAdminOpsRealtimeBridge,
} from "@/components/admin/store-points/admin-store-point-pending-context";
export { useAdminStorePointPendingCount, useAdminOpsRealtimeBridge };

const SOUND_SEEN_KEY = "admin-feed-ad-sound-seen-v1";

function loadSeenIds(): Set<string> {
  try {
    const raw = sessionStorage.getItem(SOUND_SEEN_KEY);
    const arr = raw ? (JSON.parse(raw) as unknown) : [];
    return new Set(Array.isArray(arr) ? arr.map(String) : []);
  } catch {
    return new Set();
  }
}

function persistSeenIds(ids: Set<string>) {
  try {
    sessionStorage.setItem(SOUND_SEEN_KEY, JSON.stringify([...ids].slice(-80)));
  } catch {
    /* ignore */
  }
}


/** 실시간 지연 여유 — 소리 엔진의 세션 시작 기준(HORIZON_GRACE_MS)과 같은 15초 */
const SHELL_MOUNT_GRACE_MS = 15_000;

/** 감사 C-2 — 행 created_at 이 공통 틀이 열리기(여유 15초) 전이면 이미 있던 행 → 소리 없음. 시각이 없으면 막지 않는다(INSERT = 새 행). */
export function isBeforeShellMount(createdAt: string | null | undefined, mountedAtMs: number): boolean {
  if (typeof createdAt !== "string" || !createdAt.trim()) return false;
  const ms = Date.parse(createdAt);
  if (!Number.isFinite(ms)) return false;
  return ms < mountedAtMs - SHELL_MOUNT_GRACE_MS;
}

export function AdminStorePointPendingProvider({ children }: { children: ReactNode }) {
  const { safeT } = useI18n();
  const [pendingCount, setPendingCount] = useState(0);
  /** 최종 감사 D3: 권한 조회 실패로 고객센터 구독을 빼고 붙었을 때, 권한을 읽으면 +1 → 공통 구독을 다시 붙인다 */
  const [realtimeMeRetryTick, setRealtimeMeRetryTick] = useState(0);
  /**
   * 감사 SD13 (2026-12-03) — 이 탭이 관리자 운영 담당인가. 담당 탭만 실시간 채널을 열고 다른 탭에 중계한다.
   * null = 아직 판정 전 — 판정을 받기 전에는 실시간 효과를 돌리지 않는다(첫 화면에서 중계 쪽으로 한 번 돌고 숫자를 1번 더 읽는 일 없게 · 재감사 5).
   * 잠금이 없는 브라우저는 바로 담당.
   */
  const [opsLeader, setOpsLeader] = useState<boolean | null>(null);
  /** 재감사 8 — 담당 탭의 실시간 인증이 실패하면 10초 뒤 다시 시도(최대 3번). 모든 탭이 담당 탭 하나에 기대므로. */
  const authRetryCountRef = useRef(0);
  /** 담당이 아니었다가 담당이 된 탭 — 넘겨받는 사이 놓친 신호가 있을 수 있어 구독 직후 숫자를 1번 다시 읽는다 */
  const wasOpsFollowerRef = useRef(false);
  useEffect(() => subscribeAdminOpsLeader(setOpsLeader), []);
  const [cashChargePendingCount, setCashChargePendingCount] = useState(0);
  const [userChargePendingCount, setUserChargePendingCount] = useState(0);
  const [feedAdPendingCount, setFeedAdPendingCount] = useState(0);
  const [tradePromoPendingCount, setTradePromoPendingCount] = useState(0);
  const [supportActionableCount, setSupportActionableCount] = useState(0);
  const [deliveryAdOpsPendingCount, setDeliveryAdOpsPendingCount] = useState(0);
  const [memberInquiryOpenCount, setMemberInquiryOpenCount] = useState(0);
  const [platformInquiryOpenCount, setPlatformInquiryOpenCount] = useState(0);
  const [tradeReportsCount, setTradeReportsCount] = useState(0);
  const [storeReportsCount, setStoreReportsCount] = useState(0);
  const [communityReportsCount, setCommunityReportsCount] = useState(0);
  const [globalReportsCount, setGlobalReportsCount] = useState(0);
  const [storeApplicationsCount, setStoreApplicationsCount] = useState(0);
  const [ordersAttentionCount, setOrdersAttentionCount] = useState(0);
  const [settlementsActionableCount, setSettlementsActionableCount] = useState(0);
  const [coinWithdrawalsCount, setCoinWithdrawalsCount] = useState(0);
  const [platformPopupPendingCount, setPlatformPopupPendingCount] = useState(0);
  const [partnerPendingCount, setPartnerPendingCount] = useState(0);
  const [deliveryAlertsCount, setDeliveryAlertsCount] = useState(0);
  const [messengerActionableCount, setMessengerActionableCount] = useState(0);
  const [queueUnavailable, setQueueUnavailable] = useState<string[]>([]);
  const [adminBellCount, setAdminBellCount] = useState(0);
  const [queueCategories, setQueueCategories] = useState<AdminActionQueueCategoryResult[]>([]);
  const [queueTotalComplete, setQueueTotalComplete] = useState(true);
  const [queueLoadState, setQueueLoadState] = useState<"loading" | "ok" | "error">("loading");
  const [awarenessToast, setAwarenessToast] = useState<AwarenessToast | null>(null);
  const awarenessToastTimeoutRef = useRef<number | null>(null);
  const rtTimeoutRef = useRef<number | null>(null);
  /** 전체 수정 계약 §4 A-2: 받은 알림 다시 읽기 예약 — 구독을 다시 붙여도(효과 재실행) 하나로 묶이게 화면 틀 수명 동안 1개 */
  const supportInboxRefreshRef = useRef<ReturnType<typeof createAdminInboxRefreshScheduler> | null>(null);
  const seenFeedIdsRef = useRef<Set<string> | null>(null);
  const prevFeedCountRef = useRef(0);
  /** 감사 C-2 — 이 틀이 열린 시각. 그 전에 만들어진 행의 실시간 이벤트는 소리를 내지 않는다(예전 채우기 요청 대신). */
  const shellMountedAtRef = useRef(Date.now());
  const [adminOpsPrefRow, setAdminOpsPrefRow] =
    useState<AdminNotificationPreferenceStorageRow | null>(null);

  const adminOpsPreferences: NormalizedNotificationPreferenceSnapshot = useMemo(
    () => preferencesFromAdminOpsStorageRow(adminOpsPrefRow),
    [adminOpsPrefRow]
  );

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      const userId = getCurrentUser()?.id?.trim() ?? "";
      if (!userId) {
        setAdminOpsPrefRow(null);
        return;
      }
      void fetchAdminNotificationPreferencesRow(userId).then((row) => {
        if (!cancelled) setAdminOpsPrefRow(row);
      });
    };
    load();
    // D-8: 설정 화면에서 운영 알림음을 바꾸면 같은 탭에서 바로 다시 읽는다.
    window.addEventListener(ADMIN_OPS_SOUND_PREFERENCE_CHANGED, load);
    return () => {
      cancelled = true;
      window.removeEventListener(ADMIN_OPS_SOUND_PREFERENCE_CHANGED, load);
    };
  }, []);

  const ingestAdminOpsSoundIfPrefAllowed = useCallback(
    (input: {
      sourceTable: string;
      rowId: string;
      createdAt?: string | null;
    }) => {
      // Eligible event already selected by caller; preference only suppresses sound.
      if (!allowAdminOpsSoundAfterPreference(true, adminOpsPreferences)) return;
      if (isBeforeShellMount(input.createdAt, shellMountedAtRef.current)) return;
      ingestAdminOpsSound({ sourceTable: input.sourceTable, canonicalEventId: input.rowId });
    },
    [adminOpsPreferences]
  );

  const maybeIngestAdminOpsSound = useCallback(
    (input: {
      eventType: "INSERT" | "UPDATE";
      sourceTable: string;
      rowId: string;
      /** 다시 대기로 돌아온 UPDATE 는 `${id}:reopen:${n}` (SD10) — 없으면 rowId */
      canonicalEventId?: string;
      createdAt?: string | null;
      oldRow?: Record<string, unknown> | null;
      newRow?: Record<string, unknown> | null;
    }) => {
      const semanticEligible = shouldPlayAdminOpsSound({
        eventType: input.eventType,
        sourceTable: input.sourceTable,
        oldRow: input.oldRow,
        newRow: input.newRow,
      });
      if (!allowAdminOpsSoundAfterPreference(semanticEligible, adminOpsPreferences)) {
        return;
      }
      if (isBeforeShellMount(input.createdAt, shellMountedAtRef.current)) return;
      ingestAdminOpsSound({
        sourceTable: input.sourceTable,
        canonicalEventId: input.canonicalEventId ?? input.rowId,
      });
    },
    [adminOpsPreferences]
  );

  const dismissAwarenessToast = useCallback(() => {
    if (awarenessToastTimeoutRef.current) window.clearTimeout(awarenessToastTimeoutRef.current);
    awarenessToastTimeoutRef.current = null;
    setAwarenessToast(null);
  }, []);

  const showAwarenessToast = useCallback((toast: AwarenessToast) => {
    setAwarenessToast(toast);
    if (awarenessToastTimeoutRef.current) window.clearTimeout(awarenessToastTimeoutRef.current);
    awarenessToastTimeoutRef.current = window.setTimeout(() => {
      awarenessToastTimeoutRef.current = null;
      setAwarenessToast(null);
    }, 8000);
  }, []);

  const markMemberPointChargeAlert = useCallback(
    (requestId: string, meta?: { amount?: number | null }) => {
      const id = String(requestId ?? "").trim();
      if (!id) return;
      const amount =
        meta?.amount != null && Number.isFinite(Number(meta.amount))
          ? `${formatAdminNumber(meta.amount)}P`
          : "";
      const label = [
        safeT("admin_member_point_charge_toast_title"),
        amount || null,
      ]
        .filter(Boolean)
        .join(" · ");
      showAwarenessToast({
        kind: "member_point_charge",
        requestId: id,
        label,
        href: adminMemberPointChargeDetailHref(id),
      });
    },
    [safeT, showAwarenessToast]
  );

  const markStorePointChargeAlert = useCallback(
    (requestId: string, meta?: { amount?: number | null }) => {
      const id = String(requestId ?? "").trim();
      if (!id) return;
      const amount =
        meta?.amount != null && Number.isFinite(Number(meta.amount))
          ? `${formatAdminNumber(meta.amount)}P`
          : "";
      const label = [
        safeT("admin_store_point_charge_toast_title"),
        amount || null,
      ]
        .filter(Boolean)
        .join(" · ");
      showAwarenessToast({
        kind: "store_point_charge",
        requestId: id,
        label,
        href: adminStorePointChargeFocusHref(id),
      });
    },
    [safeT, showAwarenessToast]
  );

  const markMemberCareInquiryAlert = useCallback(
    (threadId: string, meta?: { subject?: string | null }) => {
      const id = String(threadId ?? "").trim();
      if (!id) return;
      const subject = String(meta?.subject ?? "").trim().slice(0, 80);
      const label = [
        safeT("admin_member_care_inquiry_toast_title"),
        subject || null,
      ]
        .filter(Boolean)
        .join(" · ");
      showAwarenessToast({
        kind: "member_care_inquiry",
        requestId: id,
        label,
        href: resolveAdminMemberCareInquiryHref(id),
      });
    },
    [safeT, showAwarenessToast]
  );

  const markPlatformInquiryAlert = useCallback(
    (inquiryId: string, meta?: { subject?: string | null; inquiryKind?: string | null }) => {
      const id = String(inquiryId ?? "").trim();
      if (!id) return;
      const subject = String(meta?.subject ?? "").trim().slice(0, 80);
      const kind = String(meta?.inquiryKind ?? "").trim();
      const title =
        kind === "account_request"
          ? safeT("admin_platform_inquiry_account_toast_title")
          : safeT("admin_platform_inquiry_toast_title");
      const label = [title, subject || null].filter(Boolean).join(" · ");
      showAwarenessToast({
        kind: "platform_inquiry",
        requestId: id,
        label,
        href: resolveAdminPlatformInquiryHref(id),
      });
    },
    [safeT, showAwarenessToast]
  );

  const markTradeReportAlert = useCallback(
    (reportId: string) => {
      const id = String(reportId ?? "").trim();
      if (!id) return;
      showAwarenessToast({
        kind: "trade_report",
        requestId: id,
        label: safeT("admin_trade_report_toast_title"),
        href: resolveAdminTradeReportHref(id),
      });
    },
    [safeT, showAwarenessToast]
  );

  const markCommunityReportAlert = useCallback(
    (reportId: string) => {
      const id = String(reportId ?? "").trim();
      if (!id) return;
      showAwarenessToast({
        kind: "community_report",
        requestId: id,
        label: safeT("admin_community_report_toast_title"),
        href: resolveAdminCommunityReportHref(id),
      });
    },
    [safeT, showAwarenessToast]
  );

  const markStoreReportAlert = useCallback(
    (reportId: string, meta?: { storeName?: string | null }) => {
      const id = String(reportId ?? "").trim();
      if (!id) return;
      const storeName = String(meta?.storeName ?? "").trim().slice(0, 60);
      showAwarenessToast({
        kind: "store_report",
        requestId: id,
        label: [
          safeT("admin_store_report_toast_title"),
          storeName || null,
        ]
          .filter(Boolean)
          .join(" · "),
        href: resolveAdminStoreReportHref(id),
      });
    },
    [safeT, showAwarenessToast]
  );

  const markStoreApplicationAlert = useCallback(
    (storeId: string, meta?: { storeName?: string | null }) => {
      const id = String(storeId ?? "").trim();
      if (!id) return;
      const storeName = String(meta?.storeName ?? "").trim().slice(0, 60);
      showAwarenessToast({
        kind: "store_application",
        requestId: id,
        label: [
          safeT("admin_store_application_toast_title"),
          storeName || null,
        ]
          .filter(Boolean)
          .join(" · "),
        href: resolveAdminStoreApplicationHref(id),
      });
    },
    [safeT, showAwarenessToast]
  );

  const markFeedAdAlert = useCallback(
    async (requestId: string, meta?: { domain?: string; placement?: string; pointCost?: number }) => {
      if (typeof window === "undefined") return;
      if (!seenFeedIdsRef.current) seenFeedIdsRef.current = loadSeenIds();
      const seen = seenFeedIdsRef.current;
      if (!requestId || seen.has(requestId)) return;
      seen.add(requestId);
      persistSeenIds(seen);

      const domain = meta?.domain ?? "";
      const point = meta?.pointCost != null ? `${formatAdminNumber(meta.pointCost)}P` : "";
      const label = [
        safeT("admin_feed_ad_toast_title"),
        domain || null,
        point || null,
      ]
        .filter(Boolean)
        .join(" · ");

      showAwarenessToast({
        kind: "feed_ad",
        requestId,
        label,
        href: `/admin/feed-ad-requests/${encodeURIComponent(requestId)}`,
      });

      ingestAdminOpsSoundIfPrefAllowed({
        sourceTable: "feed_ad_requests",
        rowId: requestId,
      });
    },
    [safeT, showAwarenessToast, ingestAdminOpsSoundIfPrefAllowed]
  );

  /**
   * Phase 3 A1 — Support awareness = one toast + one sound per customer PUBLIC message
   * (new case seed included). Trigger is `support_messages` INSERT, never `support_cases`
   * UPDATE (Realtime old row carries only the PK → status "was/now" cannot be judged, so
   * admin-side assign/priority/read/notes used to fire false toasts).
   */
  const markSupportMessageAlert = useCallback(
    (message: { id: string; caseId: string; body: string | null }) => {
      const messageId = String(message.id ?? "").trim();
      const caseId = String(message.caseId ?? "").trim();
      if (!messageId || !caseId) return;
      const preview = String(message.body ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
      void (async () => {
        let caseNo = "";
        let audience: string | null = null;
        const sb = getSupabaseClient();
        if (sb) {
          // Read-only lookup (admin RLS select). Never the admin detail GET — that marks read.
          const { data } = await sb
            .from("support_cases")
            .select("public_case_no, audience")
            .eq("id", caseId)
            .maybeSingle();
          const row = data as { public_case_no?: string | null; audience?: string | null } | null;
          caseNo = String(row?.public_case_no ?? "").trim();
          audience = row?.audience ?? null;
        }
        const label = [
          safeT("admin_support_case_toast_title"),
          audience ? supportAudienceLabel(audience, safeT) : null,
          caseNo || null,
          preview || null,
        ]
          .filter(Boolean)
          .join(" · ");
        showAwarenessToast({
          kind: "support_case",
          requestId: caseId,
          label,
          href: `/admin/support/${encodeURIComponent(caseId)}`,
        });
      })();
      ingestAdminOpsSoundIfPrefAllowed({
        sourceTable: "support_messages",
        rowId: messageId,
      });
    },
    [safeT, showAwarenessToast, ingestAdminOpsSoundIfPrefAllowed]
  );

  /**
   * DIPICK 최종 감사 C-2 (2026-12-02): 예전에는 공통 틀을 열 때마다 「이미 있는 처리 대기 행」 을 소리 소비로 채우려고
   * 목록 요청 9개(포인트 충전 2·문의 2·신고 4·피드 광고 1)를 보냈다. 소리는 실시간 INSERT 에서만 나고,
   * 아래 `isBeforeShellMount` 가 이 틀이 열리기 전에 만들어진 행(created_at)을 걸러 같은 결과를 낸다 → 채우기 요청 없음.
   */

  /** 마지막으로 종을 읽기 시작한 시각(주기·보임·실시간·변경 이벤트 모두) — 주기 조회 차례 판정용 */
  const bellLastRefreshAtRef = useRef(0);
  /** 종 요청 순번 — 늦게 도착한 옛 응답 버리기 (`admin-bell-latest-response.ts`) */
  const bellLatestGateRef = useRef<AdminBellLatestResponseGate | null>(null);
  if (bellLatestGateRef.current == null) bellLatestGateRef.current = createAdminBellLatestResponseGate();
  const bellLastInputAtRef = useRef(Date.now());

  /**
   * fresh = 실시간 신호·이 창의 처리 직후 — 서버 종 캐시를 건너뛴다.
   * 주기·다시 보임 조회는 서버 공유 캐시(여러 창이 같은 집계)를 쓴다.
   */
  const refresh = useCallback(async (opts?: { fresh?: boolean }) => {
    bellLastRefreshAtRef.current = Date.now();
    /** 이 호출 시작 때 반영돼 있던 번호 — 요청이 예외로 끝났을 때 그 사이 더 새 응답이 반영됐으면 오류 표시를 하지 않는다 */
    const appliedAtCall = bellLatestGateRef.current!.appliedSeq();
    try {
      /** 2026-11-22 — 받은 알림 요약은 75초에 1번만 함께(헤더 아이콘이 따로 폴링하지 않음) */
      const withInbox = isAdminInboxSummaryDue();
      const fresh = opts?.fresh === true;
      /** 새로 읽기는 조정기(`admin-bell-realtime-throttle.ts`)만 내보내 한 번에 1개 — 합쳐질 일이 없다 */
      const flightKey = `admin:bell:summary-json${withInbox ? ":inbox" : ""}${fresh ? ":fresh" : ""}`;
      const base = withInbox ? "/api/admin/admin-bell?with_inbox=1" : "/api/admin/admin-bell";
      const url = fresh ? `${base}${withInbox ? "&" : "?"}fresh=1` : base;
      const { resOk, json, seq } = await runSingleFlight(flightKey, async () => {
        /** 요청 순번 — 합류한 호출도 같은 번호(같은 응답) */
        const seq = bellLatestGateRef.current!.begin();
        const res = await adminFetch(url, {
          credentials: "include",
          cache: "no-store",
          dedupeKey: flightKey,
          /** 새로 읽기는 클라이언트 5초 응답 캐시도 쓰지 않는다 (간격은 조정기가 지킨다) */
          cacheTtlMs: fresh ? 0 : 5_000,
        });
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          total?: number;
          total_complete?: boolean;
          categories?: AdminActionQueueCategoryResult[];
          unavailable?: string[];
          inbox?: Parameters<typeof adminInboxSummaryViewFromPayload>[0];
          by_category?: {
            charges?: number;
            store_charges?: number;
            cash_charges?: number;
            user_charges?: number;
            feed_ad_requests?: number;
            trade_promo_pending?: number;
            support_actionable?: number;
            delivery_ad_ops?: number;
            member_inquiry_open?: number;
            platform_inquiry_open?: number;
            trade_reports?: number;
            store_reports?: number;
            community_reports?: number;
            global_reports?: number;
            store_applications?: number;
            alerts?: number;
            orders_attention?: number;
            settlements_actionable?: number;
            coin_withdrawals?: number;
            platform_popup_pending?: number;
            partner_pending?: number;
            messenger_actionable?: number;
          };
        };
        return { resOk: res.ok, json, seq };
      });
      /**
       * 늦게 도착한 옛 응답은 버린다 — 나중에 시작한 요청의 결과가 이미 화면에 있으면 덮어쓰지 않는다
       * (예전 「처리 0.8초 뒤 한 번 더 읽기」가 막으려던 것. 그 읽기는 5초 응답 캐시에 막혀 동작하지 않았다).
       */
      if (!bellLatestGateRef.current!.accept(seq)) return;
      if (withInbox) {
        const inboxFetchOk = resOk && json.ok === true && Boolean(json.inbox?.ok);
        publishAdminInboxSummary(adminInboxSummaryViewFromPayload(json.inbox ?? null, resOk && json.ok === true), Date.now(), {
          fetchOk: inboxFetchOk,
        });
      }
      if (!resOk || !json.ok) {
        // Keep last good values but mark them stale — never silently present them as current.
        setQueueLoadState("error");
        return;
      }
      if (resOk && json.ok) {
        setAdminBellCount(Math.max(0, Math.floor(Number(json.total) || 0)));
        setQueueTotalComplete(json.total_complete !== false);
        setQueueCategories(Array.isArray(json.categories) ? json.categories : []);
        setQueueLoadState("ok");
        const storeCharges = Math.max(0, Math.floor(Number(json.by_category?.store_charges) || 0));
        const cashCharges = Math.max(0, Math.floor(Number(json.by_category?.cash_charges) || 0));
        const userCharges = Math.max(0, Math.floor(Number(json.by_category?.user_charges) || 0));
        const feedAds = Math.max(0, Math.floor(Number(json.by_category?.feed_ad_requests) || 0));
        const tradePromo = Math.max(0, Math.floor(Number(json.by_category?.trade_promo_pending) || 0));
        const supportActionable = Math.max(
          0,
          Math.floor(Number(json.by_category?.support_actionable) || 0)
        );
        const deliveryAdOps = Math.max(
          0,
          Math.floor(Number(json.by_category?.delivery_ad_ops) || 0)
        );
        const memberInquiry = Math.max(
          0,
          Math.floor(Number(json.by_category?.member_inquiry_open) || 0)
        );
        const platformInquiry = Math.max(
          0,
          Math.floor(Number(json.by_category?.platform_inquiry_open) || 0)
        );
        const tradeReports = Math.max(
          0,
          Math.floor(Number(json.by_category?.trade_reports) || 0)
        );
        const storeReports = Math.max(
          0,
          Math.floor(Number(json.by_category?.store_reports) || 0)
        );
        const communityReports = Math.max(
          0,
          Math.floor(Number(json.by_category?.community_reports) || 0)
        );
        const globalReports = Math.max(
          0,
          Math.floor(Number(json.by_category?.global_reports) || tradeReports + communityReports)
        );
        const storeApplications = Math.max(
          0,
          Math.floor(Number(json.by_category?.store_applications) || 0)
        );
        setPendingCount(storeCharges);
        setCashChargePendingCount(cashCharges);
        setUserChargePendingCount(userCharges);
        setFeedAdPendingCount(feedAds);
        setTradePromoPendingCount(tradePromo);
        setSupportActionableCount(supportActionable);
        setDeliveryAdOpsPendingCount(deliveryAdOps);
        setMemberInquiryOpenCount(memberInquiry);
        setPlatformInquiryOpenCount(platformInquiry);
        setTradeReportsCount(tradeReports);
        setStoreReportsCount(storeReports);
        setCommunityReportsCount(communityReports);
        setGlobalReportsCount(globalReports);
        setStoreApplicationsCount(storeApplications);
        setOrdersAttentionCount(Math.max(0, Math.floor(Number(json.by_category?.orders_attention) || 0)));
        setSettlementsActionableCount(
          Math.max(0, Math.floor(Number(json.by_category?.settlements_actionable) || 0))
        );
        setCoinWithdrawalsCount(Math.max(0, Math.floor(Number(json.by_category?.coin_withdrawals) || 0)));
        setPlatformPopupPendingCount(
          Math.max(0, Math.floor(Number(json.by_category?.platform_popup_pending) || 0))
        );
        setPartnerPendingCount(Math.max(0, Math.floor(Number(json.by_category?.partner_pending) || 0)));
        setDeliveryAlertsCount(Math.max(0, Math.floor(Number(json.by_category?.alerts) || 0)));
        setMessengerActionableCount(
          Math.max(0, Math.floor(Number(json.by_category?.messenger_actionable) || 0))
        );
        setQueueUnavailable(Array.isArray(json.unavailable) ? json.unavailable.map(String) : []);
        prevFeedCountRef.current = feedAds;
      }
    } catch {
      if (bellLatestGateRef.current!.appliedSeq() !== appliedAtCall) return;
      setQueueLoadState("error");
    }
  }, []);


  /**
   * 새로 읽기 조정기 — 실시간 신호·알림 변경·이 창의 처리 직후 새로 읽기를 모두 여기서만 내보낸다
   * (`admin-bell-realtime-throttle.ts`: 동시 1개 · 실시간은 창마다 5초 최대 1번 · 처리 직후는 바로 · 신호 놓침 없음).
   */
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const realtimeThrottleRef = useRef<AdminBellRealtimeThrottle | null>(null);
  if (realtimeThrottleRef.current == null) {
    realtimeThrottleRef.current = createAdminBellRealtimeThrottle({
      run: () => refreshRef.current({ fresh: true }),
    });
  }
  useEffect(() => {
    const throttle = realtimeThrottleRef.current;
    throttle?.resume();
    return () => throttle?.dispose();
  }, []);

  /** 이 창의 처리 직후(문의 답변 등 화면이 부르는 refresh 포함) = 조정기로 바로 새로 읽기 */
  const refreshAfterAction = useCallback(
    () => realtimeThrottleRef.current?.action() ?? Promise.resolve(),
    []
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    /**
     * 2026-11-29 (Owner 「넣어라」) — `lib/admin/admin-bell-poll-policy.ts`: 다시 보임은 75초 지났을 때만,
     * 입력 없이 10분이면 주기를 5분으로 늦춘다(멈추지 않음). 실시간·변경 이벤트 조회는 그대로.
     */
    const onVis = () => {
      if (document.visibilityState !== "visible") return;
      bellLastInputAtRef.current = Date.now();
      if (adminBellPollDue({ now: Date.now(), lastRefreshAt: bellLastRefreshAtRef.current, lastInputAt: Date.now() })) {
        void refresh();
      }
    };
    const offActivity = subscribeAdminUserActivity(() => {
      const now = Date.now();
      const wasIdle = adminBellIsIdle(now, bellLastInputAtRef.current);
      bellLastInputAtRef.current = now;
      /** 늦춘 주기에서 깨어남 — 75초가 지났으면 바로 1번 */
      if (wasIdle && document.visibilityState === "visible" && now - bellLastRefreshAtRef.current >= ADMIN_BELL_POLL_MS) {
        void refresh();
      }
    });
    const onUpdated = () => realtimeThrottleRef.current?.trigger();
    /**
     * Admin mutation in this tab → 조정기로 바로 새로 읽기.
     * 예전 「0.8초 뒤 한 번 더」(진행 중 옛 응답 덮어쓰기 방지)는 refresh 의 요청 순번 확인이 대신한다.
     */
    const onQueueChanged = () => {
      void refreshAfterAction();
    };
    window.addEventListener("visibilitychange", onVis);
    window.addEventListener(KASAMA_NOTIFICATIONS_UPDATED, onUpdated);
    window.addEventListener(ADMIN_QUEUE_CHANGED_EVENT, onQueueChanged);
    const id = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      if (
        !adminBellPollDue({
          now: Date.now(),
          lastRefreshAt: bellLastRefreshAtRef.current,
          lastInputAt: bellLastInputAtRef.current,
        })
      ) {
        return;
      }
      void refresh();
    }, ADMIN_BELL_POLL_CHECK_MS);

    return () => {
      offActivity();
      window.removeEventListener("visibilitychange", onVis);
      window.removeEventListener(KASAMA_NOTIFICATIONS_UPDATED, onUpdated);
      window.removeEventListener(ADMIN_QUEUE_CHANGED_EVENT, onQueueChanged);
      window.clearInterval(id);
    };
  }, [refresh, refreshAfterAction]);

  /** 감사 C-12 — 실시간 구독이 부르는 처리 함수 (매 렌더 최신으로 바꿔 끼움) */
  const rtHandlers = {
    markFeedAdAlert,
    markMemberPointChargeAlert,
    markStorePointChargeAlert,
    markMemberCareInquiryAlert,
    markPlatformInquiryAlert,
    markTradeReportAlert,
    markCommunityReportAlert,
    markStoreReportAlert,
    markStoreApplicationAlert,
    markSupportMessageAlert,
    maybeIngestAdminOpsSound,
    ingestAdminOpsSoundIfPrefAllowed,
  };
  const rtHandlersRef = useRef(rtHandlers);
  rtHandlersRef.current = rtHandlers;

  useEffect(() => {
    if (opsLeader === null) return;
    const sb = getSupabaseClient();
    if (!sb) {
      traceAdminSound("RT_CLIENT", { ok: false, reason: "no_supabase_client" });
      return;
    }
    type RtHandlers = typeof rtHandlersRef.current;
    const markFeedAdAlert = (...a: Parameters<RtHandlers["markFeedAdAlert"]>) => rtHandlersRef.current.markFeedAdAlert(...a);
    const markMemberPointChargeAlert = (...a: Parameters<RtHandlers["markMemberPointChargeAlert"]>) => rtHandlersRef.current.markMemberPointChargeAlert(...a);
    const markStorePointChargeAlert = (...a: Parameters<RtHandlers["markStorePointChargeAlert"]>) => rtHandlersRef.current.markStorePointChargeAlert(...a);
    const markMemberCareInquiryAlert = (...a: Parameters<RtHandlers["markMemberCareInquiryAlert"]>) => rtHandlersRef.current.markMemberCareInquiryAlert(...a);
    const markPlatformInquiryAlert = (...a: Parameters<RtHandlers["markPlatformInquiryAlert"]>) => rtHandlersRef.current.markPlatformInquiryAlert(...a);
    const markTradeReportAlert = (...a: Parameters<RtHandlers["markTradeReportAlert"]>) => rtHandlersRef.current.markTradeReportAlert(...a);
    const markCommunityReportAlert = (...a: Parameters<RtHandlers["markCommunityReportAlert"]>) => rtHandlersRef.current.markCommunityReportAlert(...a);
    const markStoreReportAlert = (...a: Parameters<RtHandlers["markStoreReportAlert"]>) => rtHandlersRef.current.markStoreReportAlert(...a);
    const markStoreApplicationAlert = (...a: Parameters<RtHandlers["markStoreApplicationAlert"]>) => rtHandlersRef.current.markStoreApplicationAlert(...a);
    const markSupportMessageAlert = (...a: Parameters<RtHandlers["markSupportMessageAlert"]>) => rtHandlersRef.current.markSupportMessageAlert(...a);
    const maybeIngestAdminOpsSound = (...a: Parameters<RtHandlers["maybeIngestAdminOpsSound"]>) => rtHandlersRef.current.maybeIngestAdminOpsSound(...a);
    const ingestAdminOpsSoundIfPrefAllowed = (...a: Parameters<RtHandlers["ingestAdminOpsSoundIfPrefAllowed"]>) => rtHandlersRef.current.ingestAdminOpsSoundIfPrefAllowed(...a);

    let cancelled = false;
    let channel: ReturnType<typeof sb.channel> | null = null;
    let removeMeReadyListener: (() => void) | null = null;
    /** SD13 — 담당 탭은 채널을 열고 받은 신호를 중계, 다른 탭은 중계만 받는다(같은 처리 함수). */
    const leaderMode = opsLeader;
    const regainedLeadership = leaderMode && wasOpsFollowerRef.current;
    if (!leaderMode) wasOpsFollowerRef.current = true;
    const relay = openAdminOpsRelay();
    let offRelay: (() => void) | null = null;
    const routes = new Map<string, (payload: never) => void>();
    /**
     * 채널 대리 — `.on(…)` 으로 붙이는 처리 함수를 키(표:이벤트)로 등록한다.
     * 담당 탭: 진짜 채널에 붙이고, 받은 신호를 처리하면서 다른 탭에 중계한다.
     * 담당이 아닌 탭: 진짜 채널 없이 등록만(연결 없음) — 중계로 받은 신호를 같은 처리 함수로 넘긴다.
     */
    type LooseOn = (type: string, filter: { event?: string; table?: string }, cb: (payload: unknown) => void) => unknown;
    const relayChannel = (base: RealtimeChannel | null): RealtimeChannel => {
      const proxy = {
        on(type: string, filter: { event?: string; table?: string }, cb: (payload: unknown) => void) {
          const key = `${filter.table ?? ""}:${filter.event ?? ""}`;
          routes.set(key, cb as (payload: never) => void);
          if (base) {
            (base.on as unknown as LooseOn).call(base, type, filter, (payload: unknown) => {
              relay.post(key, payload, isAdminOpsLeaderNow());
              cb(payload);
            });
          }
          return proxy;
        },
        subscribe(callback: (status: string) => void) {
          if (!base) throw new Error("admin_ops_relay_follower_subscribe");
          return base.subscribe(callback);
        },
      };
      return proxy as unknown as RealtimeChannel;
    };
    /** SD10·SD12 — 신고·매장 행의 마지막 상태(실시간 UPDATE 의 이전 행엔 id 만 옴, 운영 DB REPLICA IDENTITY DEFAULT) */
    const opsStatus = createOpsStatusTracker();

    const scheduleRefresh = () => {
      if (rtTimeoutRef.current) window.clearTimeout(rtTimeoutRef.current);
      rtTimeoutRef.current = window.setTimeout(() => {
        rtTimeoutRef.current = null;
        realtimeThrottleRef.current?.trigger();
      }, 300);
    };

    const rowIdFromPayload = (payload: { new?: unknown; old?: unknown }) => {
      const next = payload.new && typeof payload.new === "object" ? (payload.new as { id?: unknown }) : null;
      const prev = payload.old && typeof payload.old === "object" ? (payload.old as { id?: unknown }) : null;
      return String(next?.id ?? prev?.id ?? "").trim();
    };

    const createdAtFromPayload = (payload: { new?: unknown }) => {
      const next =
        payload.new && typeof payload.new === "object"
          ? (payload.new as { created_at?: unknown; requested_at?: unknown })
          : null;
      const v = next?.created_at ?? next?.requested_at;
      return typeof v === "string" && v.trim() ? v : null;
    };

    const amountFromPayload = (payload: { new?: unknown }) => {
      const next =
        payload.new && typeof payload.new === "object"
          ? (payload.new as { point_amount?: unknown })
          : null;
      const n = Number(next?.point_amount);
      return Number.isFinite(n) ? n : null;
    };

    const rowAsRecord = (value: unknown): Record<string, unknown> | null =>
      value && typeof value === "object" ? (value as Record<string, unknown>) : null;

    const markReportOpsAlert = (
      sourceTable: "reports" | "store_reports" | "community_reports" | "stores",
      rowId: string,
      newRow: Record<string, unknown> | null
    ) => {
      if (sourceTable === "reports") {
        markTradeReportAlert(rowId);
      } else if (sourceTable === "community_reports") {
        markCommunityReportAlert(rowId);
      } else if (sourceTable === "store_reports") {
        markStoreReportAlert(rowId);
      } else if (sourceTable === "stores") {
        markStoreApplicationAlert(rowId, {
          storeName: typeof newRow?.store_name === "string" ? newRow.store_name : null,
        });
      }
    };

    const handleReportOpsChange = (
      sourceTable: "reports" | "store_reports" | "community_reports" | "stores",
      payload: { eventType?: string; new?: unknown; old?: unknown }
    ) => {
      const eventType = payload.eventType === "INSERT" ? "INSERT" : "UPDATE";
      const newRow = rowAsRecord(payload.new);
      const oldRow = rowAsRecord(payload.old);
      const rowId = String(newRow?.id ?? oldRow?.id ?? "").trim();
      const status = opsRowStatus(newRow);
      const statusKey = `${sourceTable}:${rowId}`;
      if (eventType === "INSERT") {
        if (rowId) opsStatus.seen(statusKey, status);
        if (
          rowId &&
          shouldPlayAdminOpsSound({
            eventType: "INSERT",
            sourceTable,
            newRow,
            oldRow,
          })
        ) {
          maybeIngestAdminOpsSound({
            eventType: "INSERT",
            sourceTable,
            rowId,
            createdAt: createdAtFromPayload(payload),
            newRow,
            oldRow,
          });
          markReportOpsAlert(sourceTable, rowId, newRow);
        }
        scheduleRefresh();
        return;
      }
      if (!rowId) {
        scheduleRefresh();
        return;
      }
      const change = opsStatus.update(statusKey, status);
      /** SD12 — 상태가 그대로면(다른 칸만 바뀜, 예: 매장 영업시간) 처리 대기 수를 다시 읽지 않는다 */
      if (change.kind === "unchanged") return;
      scheduleRefresh();
      if (change.kind !== "changed") return;
      /** SD10 — 처리 끝남 → 다시 대기로 돌아오면 새 건처럼 소리·안내 */
      const previousRow = { id: rowId, status: change.previous, approval_status: change.previous };
      if (shouldPlayAdminOpsSound({ eventType: "UPDATE", sourceTable, oldRow: previousRow, newRow })) {
        maybeIngestAdminOpsSound({
          eventType: "UPDATE",
          sourceTable,
          rowId,
          canonicalEventId: `${rowId}:reopen:${change.reopenSeq}`,
          createdAt: null,
          oldRow: previousRow,
          newRow,
        });
        markReportOpsAlert(sourceTable, rowId, newRow);
      }
    };

    void (async () => {
      /** 담당이 아닌 탭은 실시간에 붙지 않으므로 실시간 인증을 기다리지 않는다(중계만 받음) */
      const authOk = leaderMode ? await waitForSupabaseRealtimeAuth(sb) : true;
      traceAdminSound("RT_AUTH", { authOk });
      if (cancelled) return;
      if (!authOk) {
        traceAdminSound("RT_SUBSCRIBE", { status: "NO_AUTH" });
        if (authRetryCountRef.current < 3) {
          authRetryCountRef.current += 1;
          const retryTimer = window.setTimeout(() => {
            if (!cancelled) setRealtimeMeRetryTick((n) => n + 1);
          }, 10_000);
          removeMeReadyListener = () => window.clearTimeout(retryTimer);
        } else {
          /** 재감사 8 — 끝내 실시간에 붙지 못한 담당은 담당을 내려놓아 다른 탭이 이어받게 한다 */
          authRetryCountRef.current = 0;
          yieldAdminOpsLeader();
        }
        return;
      }
      authRetryCountRef.current = 0;

      // 재감사 D6-d: 권한 조회가 한 번 실패해도 support 어드민이 그 세션 내내 토스트·실시간을 잃지 않게 1회 다시 묻는다(3초 뒤).
      let me = await fetchAdminMeSnapshot().catch(() => null);
      if (!me && !cancelled) {
        await new Promise((r) => window.setTimeout(r, 3000));
        if (!cancelled) me = await fetchAdminMeSnapshot().catch(() => null);
      }
      const supportRealtimeAllowed = adminMeCanReceiveSupportRealtime(me);
      if (cancelled) return;
      // 최종 감사 D3: 두 번 다 못 읽었으면(권한을 모름) 나중에 어느 화면이든 권한을 읽는 순간 구독을 1번 다시 붙인다
      //   (콘솔은 자기 구독 없이 이 구독만 받는다 — 새로고침 전까지 실시간이 꺼져 있지 않게)
      if (!me) {
        const onMeReady = () => {
          window.removeEventListener(ADMIN_ME_SNAPSHOT_READY_EVENT, onMeReady);
          if (!cancelled) setRealtimeMeRetryTick((n) => n + 1);
        };
        window.addEventListener(ADMIN_ME_SNAPSHOT_READY_EVENT, onMeReady);
        removeMeReadyListener = () => window.removeEventListener(ADMIN_ME_SNAPSHOT_READY_EVENT, onMeReady);
      }
      const supportCountCache = createSupportCaseCountCache();
      // 전체 수정 계약 §4 A-2: 내 알림 행(admin_notifications) 생성·읽음 → 헤더 받은 알림 숫자를 바로(1번으로 묶어) 다시 읽는다
      supportInboxRefreshRef.current ??= createAdminInboxRefreshScheduler();
      const inboxRefresh = supportInboxRefreshRef.current;
      const inboxRowState = createAdminInboxRowStateCache();

      const opsChannel = relayChannel(
        leaderMode ? sb.channel("admin-ops-realtime-bridge", messengerPrivateBroadcastChannelOptions()) : null
      )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "store_point_charge_requests" },
          (payload) => {
            const rowId = rowIdFromPayload(payload);
            traceAdminSound("RT_INSERT", {
              table: "store_point_charge_requests",
              eventType: payload.eventType,
              rowId,
              newKeys:
                payload.new && typeof payload.new === "object" ? Object.keys(payload.new as object) : [],
            });
            if (payload.eventType === "INSERT" && rowId) {
              ingestAdminOpsSoundIfPrefAllowed({
                sourceTable: "store_point_charge_requests",
                rowId,
                createdAt: createdAtFromPayload(payload),
              });
              markStorePointChargeAlert(rowId, { amount: amountFromPayload(payload) });
            }
            scheduleRefresh();
          }
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "point_charge_requests" },
          (payload) => {
            const rowId = rowIdFromPayload(payload);
            traceAdminSound("RT_INSERT", {
              table: "point_charge_requests",
              eventType: payload.eventType,
              rowId,
              newKeys:
                payload.new && typeof payload.new === "object" ? Object.keys(payload.new as object) : [],
            });
            if (payload.eventType === "INSERT" && rowId) {
              ingestAdminOpsSoundIfPrefAllowed({
                sourceTable: "point_charge_requests",
                rowId,
                createdAt: createdAtFromPayload(payload),
              });
              markMemberPointChargeAlert(rowId, { amount: amountFromPayload(payload) });
            }
            scheduleRefresh();
          }
        )
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "member_admin_note_threads" },
          (payload) => {
            const row = payload.new as {
              id?: string;
              started_by?: string;
              status?: string;
              subject?: string;
            };
            const rowId = String(row?.id ?? "").trim();
            const startedBy = String(row?.started_by ?? "member").trim();
            const status = String(row?.status ?? "").trim();
            traceAdminSound("RT_INSERT", {
              table: "member_admin_note_threads",
              eventType: payload.eventType,
              rowId,
              startedBy,
              status,
            });
            if (rowId && startedBy === "member" && status === "open") {
              ingestAdminOpsSoundIfPrefAllowed({
                sourceTable: "member_admin_note_threads",
                rowId,
                createdAt: createdAtFromPayload(payload),
              });
              markMemberCareInquiryAlert(rowId, { subject: row.subject });
            }
            scheduleRefresh();
          }
        )
        .on(
          "postgres_changes",
          { event: "UPDATE", schema: "public", table: "member_admin_note_threads" },
          () => scheduleRefresh()
        )
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "platform_admin_inquiries" },
          (payload) => {
            const row = payload.new as {
              id?: string;
              status?: string;
              subject?: string;
              inquiry_kind?: string;
            };
            const rowId = String(row?.id ?? "").trim();
            const status = String(row?.status ?? "").trim();
            traceAdminSound("RT_INSERT", {
              table: "platform_admin_inquiries",
              eventType: payload.eventType,
              rowId,
              status,
            });
            if (rowId && status === "open") {
              ingestAdminOpsSoundIfPrefAllowed({
                sourceTable: "platform_admin_inquiries",
                rowId,
                createdAt: createdAtFromPayload(payload),
              });
              markPlatformInquiryAlert(rowId, {
                subject: row.subject,
                inquiryKind: row.inquiry_kind,
              });
            }
            scheduleRefresh();
          }
        )
        .on(
          "postgres_changes",
          { event: "UPDATE", schema: "public", table: "platform_admin_inquiries" },
          () => scheduleRefresh()
        )
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "feed_ad_requests" },
          (payload) => {
            const row = payload.new as {
              id?: string;
              status?: string;
              domain?: string;
              placement?: string;
              point_cost?: number;
            };
            const rowId = String(row?.id ?? "").trim();
            traceAdminSound("RT_INSERT", {
              table: "feed_ad_requests",
              eventType: payload.eventType,
              rowId,
              status: row?.status ?? null,
            });
            if (String(row.status ?? "") === "pending_review" && rowId) {
              void markFeedAdAlert(rowId, {
                domain: row.domain,
                placement: row.placement,
                pointCost: row.point_cost,
              });
            }
            scheduleRefresh();
          }
        )
        .on(
          "postgres_changes",
          { event: "UPDATE", schema: "public", table: "feed_ad_requests" },
          () => scheduleRefresh()
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "business_cash_charge_requests" },
          (payload) => {
            // N-13 — cash_charges RT_REQUIRED: 신규 요청 알림음 + 처리(UPDATE) 즉시 숫자 갱신
            const rowId = rowIdFromPayload(payload);
            traceAdminSound("RT_INSERT", {
              table: "business_cash_charge_requests",
              eventType: payload.eventType,
              rowId,
            });
            if (payload.eventType === "INSERT" && rowId) {
              ingestAdminOpsSoundIfPrefAllowed({
                sourceTable: "business_cash_charge_requests",
                rowId,
                createdAt: createdAtFromPayload(payload),
              });
            }
            scheduleRefresh();
          }
        )
        .on(
          "postgres_changes",
          { event: "UPDATE", schema: "public", table: "delivery_operation_alert_events" },
          // N-12 — 다른 관리자·탭의 경고 처리도 숫자 즉시 갱신
          () => scheduleRefresh()
        )
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "delivery_operation_alert_events" },
          (payload) => {
            const rowId = rowIdFromPayload(payload);
            traceAdminSound("RT_INSERT", {
              table: "delivery_operation_alert_events",
              eventType: payload.eventType,
              rowId,
            });
            if (rowId) {
              ingestAdminOpsSoundIfPrefAllowed({
                sourceTable: "delivery_operation_alert_events",
                rowId,
                createdAt: createdAtFromPayload(payload),
              });
            }
            scheduleRefresh();
          }
        )
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "reports" },
          (payload) => handleReportOpsChange("reports", payload)
        )
        .on(
          "postgres_changes",
          { event: "UPDATE", schema: "public", table: "reports" },
          (payload) => handleReportOpsChange("reports", payload)
        )
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "store_reports" },
          (payload) => handleReportOpsChange("store_reports", payload)
        )
        .on(
          "postgres_changes",
          { event: "UPDATE", schema: "public", table: "store_reports" },
          (payload) => handleReportOpsChange("store_reports", payload)
        )
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "community_reports" },
          (payload) => handleReportOpsChange("community_reports", payload)
        )
        .on(
          "postgres_changes",
          { event: "UPDATE", schema: "public", table: "community_reports" },
          (payload) => handleReportOpsChange("community_reports", payload)
        )
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "stores" },
          (payload) => handleReportOpsChange("stores", payload)
        )
        .on(
          "postgres_changes",
          { event: "UPDATE", schema: "public", table: "stores" },
          (payload) => handleReportOpsChange("stores", payload)
        );

      // 최종 감사 D6: 고객센터 표(support_messages·support_cases)는 support 권한 어드민만 받는다 —
      // 권한 없는 어드민 브라우저에 내부 메모 본문·문의 변경이 실시간으로 가지 않게 (서버 requireAdminPermission("support") 와 같은 판정).
      const withSupport = supportRealtimeAllowed
        ? opsChannel
            .on(
            "postgres_changes",
            { event: "INSERT", schema: "public", table: "support_messages" },
            (payload) => {
              const row = rowAsRecord(payload.new);
              const id = String(row?.id ?? "").trim();
              const caseId = String(row?.case_id ?? "").trim();
              // 점검 L13: 콘솔(/admin/support)은 자기 구독 대신 이 이벤트로 받는다 — 같은 INSERT 2번 받기 없음
              if (caseId) {
                dispatchAdminSupportMessageInsert({
                  caseId,
                  senderAdminId: row?.sender_admin_id == null ? null : String(row.sender_admin_id),
                });
              }
              // 고객 문의 2차 재감사 I: 어드민 계정이 고객으로 쓴 글은 그 어드민에게 토스트·소리를 내지 않는다(본인 행동 0)
              const selfId = getCurrentUser()?.id?.trim() ?? "";
              const fromSelf = Boolean(selfId) && String(row?.sender_user_id ?? "").trim() === selfId;
              if (
                id &&
                caseId &&
                !fromSelf &&
                shouldPlayAdminOpsSound({
                  eventType: "INSERT",
                  sourceTable: "support_messages",
                  newRow: row,
                  oldRow: null,
                })
              ) {
                markSupportMessageAlert({
                  id,
                  caseId,
                  body: typeof row?.body === "string" ? row.body : null,
                });
              }
              scheduleRefresh();
            }
            )
            .on(
              "postgres_changes",
              { event: "INSERT", schema: "public", table: "support_cases" },
              // Count refresh only — awareness comes from support_messages (A1).
              // 전체 수정 계약 §4 B-5: 콘솔(/admin/support)은 자기 구독 대신 이 이벤트로 받는다
              (payload) => {
                dispatchAdminSupportCaseChange({ eventType: "INSERT", newRow: rowAsRecord(payload.new), oldRow: null });
                scheduleRefresh();
              }
            )
            .on(
              "postgres_changes",
              { event: "UPDATE", schema: "public", table: "support_cases" },
              // Count refresh only — UPDATE old row is PK-only, never a toast/sound source.
              // 점검 M7: 상태·담당·어드민 미읽음 수가 바뀔 수 있을 때만(문의별 직전 값 표와 비교, 처음 보는 문의는 읽음).
              (payload) => {
                dispatchAdminSupportCaseChange({
                  eventType: "UPDATE",
                  newRow: rowAsRecord(payload.new),
                  oldRow: rowAsRecord(payload.old),
                });
                if (shouldRefreshSupportCountsForCaseUpdate(supportCountCache, rowAsRecord(payload.new))) {
                  scheduleRefresh();
                }
              }
            )
            .on(
              "postgres_changes",
              // 전체 수정 계약 §4 A-2: 받은 알림 숫자 신호 = 서버가 쓴 내 알림 행 그 자체(생성·읽음).
              //   추측 대기 시간 없이, 알림 행이 생기거나 읽힌 순간 헤더 숫자를 다시 읽는다(짧게 1번으로 묶음).
              { event: "*", schema: "public", table: "admin_notifications", filter: `recipient_admin_id=eq.${me?.userId ?? ""}` },
              // 재감사 1: 푸시 결과만 바뀐 UPDATE(push_status·push_attempted_at)는 숫자가 그대로라 다시 읽지 않는다
              (payload) => {
                const eventType = String(payload.eventType ?? "");
                const newRow = rowAsRecord(payload.new);
                if (shouldRefreshAdminInboxForNotificationChange(inboxRowState, eventType, newRow, rowAsRecord(payload.old))) {
                  inboxRefresh.schedule();
                }
                // 재감사 3: 고객센터 문의 알림이 새로 생김 → 그 문의를 보고 있는 콘솔이 읽음을 다시 보낸다
                if (eventType === "INSERT") {
                  const caseId = supportCaseIdFromAdminNotificationRow(newRow);
                  if (caseId) dispatchAdminSupportAlertCreated({ caseId });
                }
              }
            )
            .on(
              "postgres_changes",
              { event: "DELETE", schema: "public", table: "support_cases" },
              // B-5: 콘솔이 지운 문의를 목록에서 빼도록 넘긴다(구 콘솔 구독 `*` 와 같은 범위)
              (payload) => {
                dispatchAdminSupportCaseChange({ eventType: "DELETE", newRow: null, oldRow: rowAsRecord(payload.old) });
                scheduleRefresh();
              }
            )
        : opsChannel;
      if (!leaderMode) {
        offRelay = relay.listen((msg) => {
          const route = routes.get(msg.key);
          if (!route) return;
          /** 재감사 B — 보낸 탭이 이미 담당이 아니었고(교대 순간) 이 탭이 지금 담당이면, 이 탭이 소리를 낸다 */
          if (!msg.senderLeader && isAdminOpsLeaderNow()) route(msg.payload as never);
          else runAsRelayedAdminOpsSignal(() => route(msg.payload as never));
        });
        traceAdminSound("RT_SUBSCRIBE", { status: "RELAY_FOLLOWER" });
        return;
      }
      channel = withSupport
        .subscribe((status) => {
          traceAdminSound("RT_SUBSCRIBE", { status });
          if (status === "SUBSCRIBED") {
            void syncSupabaseRealtimeAuthFromSession(sb);
            /** 담당을 넘겨받은 탭 — 넘겨받는 사이 놓친 변경을 숫자에 반영 */
            if (regainedLeadership) scheduleRefresh();
          }
        });
    })();

    return () => {
      cancelled = true;
      removeMeReadyListener?.();
      if (awarenessToastTimeoutRef.current) window.clearTimeout(awarenessToastTimeoutRef.current);
      if (rtTimeoutRef.current) window.clearTimeout(rtTimeoutRef.current);
      // 받은 알림 다시 읽기 예약은 취소하지 않는다 — 구독을 다시 붙이는 사이 온 고객 글 알림 신호를 잃지 않게(창 이벤트 1번뿐)
      if (channel) void sb.removeChannel(channel);
      offRelay?.();
      relay.close();
    };
    // 감사 C-12 — 처리 함수는 ref 로 읽어 언어 전환·설정 변경에 구독을 다시 맺지 않는다 (refresh 는 고정 함수)
  }, [refresh, realtimeMeRetryTick, opsLeader]);

  const value = useMemo(
    () => ({
      pendingCount,
      cashChargePendingCount,
      userChargePendingCount,
      feedAdPendingCount,
      tradePromoPendingCount,
      supportActionableCount,
      deliveryAdOpsPendingCount,
      memberInquiryOpenCount,
      platformInquiryOpenCount,
      tradeReportsCount,
      storeReportsCount,
      communityReportsCount,
      globalReportsCount,
      storeApplicationsCount,
      ordersAttentionCount,
      settlementsActionableCount,
      coinWithdrawalsCount,
      platformPopupPendingCount,
      partnerPendingCount,
      deliveryAlertsCount,
      messengerActionableCount,
      queueUnavailable,
      adminBellCount,
      queueCategories,
      queueTotalComplete,
      queueLoadState,
      refresh: refreshAfterAction,
    }),
    [
      adminBellCount,
      queueCategories,
      queueTotalComplete,
      queueLoadState,
      pendingCount,
      cashChargePendingCount,
      userChargePendingCount,
      feedAdPendingCount,
      tradePromoPendingCount,
      supportActionableCount,
      deliveryAdOpsPendingCount,
      memberInquiryOpenCount,
      platformInquiryOpenCount,
      tradeReportsCount,
      storeReportsCount,
      communityReportsCount,
      globalReportsCount,
      storeApplicationsCount,
      ordersAttentionCount,
      settlementsActionableCount,
      coinWithdrawalsCount,
      platformPopupPendingCount,
      partnerPendingCount,
      deliveryAlertsCount,
      messengerActionableCount,
      queueUnavailable,
      refreshAfterAction,
    ]
  );

  return (
    <AdminStorePointPendingContext.Provider value={value}>
      {awarenessToast ? (
        <div className="fixed bottom-4 right-4 z-[60] flex max-w-sm items-start gap-2 rounded-ui-rect border border-sam-primary/40 bg-sam-surface px-4 py-3 text-sm font-medium text-sam-fg shadow-lg">
        <Link
          href={awarenessToast.href}
          /** 토스트는 새 건마다 모든 관리자 화면에 뜬다 — 미리읽기 끔(헤더 아이콘·셸 링크와 같게) */
          prefetch={false}
          onClick={dismissAwarenessToast}
          className="min-w-0 flex-1"
          role="status"
          data-testid={
            awarenessToast.kind === "member_point_charge"
              ? "admin-member-point-charge-toast"
              : awarenessToast.kind === "store_point_charge"
                ? "admin-store-point-charge-toast"
                : awarenessToast.kind === "support_case"
                  ? "admin-support-case-toast"
                  : awarenessToast.kind === "member_care_inquiry"
                  ? "admin-member-care-inquiry-toast"
                  : awarenessToast.kind === "platform_inquiry"
                    ? "admin-platform-inquiry-toast"
                    : awarenessToast.kind === "trade_report"
                      ? "admin-trade-report-toast"
                      : awarenessToast.kind === "community_report"
                        ? "admin-community-report-toast"
                        : awarenessToast.kind === "store_report"
                          ? "admin-store-report-toast"
                          : awarenessToast.kind === "store_application"
                            ? "admin-store-application-toast"
                            : "admin-feed-ad-toast"
          }
          data-request-id={awarenessToast.requestId}
        >
          <span className="block">{awarenessToast.label}</span>
          <span className="mt-1 block sam-text-helper text-sam-primary underline">
            {awarenessToast.kind === "support_case"
              ? safeT("admin_support_toast_open")
              : safeT("admin_ops_awareness_toast_open")}
          </span>
        </Link>
        <AdminActionButton
          variant="quiet"
          size="sm"
          onClick={dismissAwarenessToast}
          className="shrink-0 px-1"
          aria-label={safeT("common_close")}
          data-testid="admin-awareness-toast-close"
        >
          ×
        </AdminActionButton>
        </div>
      ) : null}
      {children}
    </AdminStorePointPendingContext.Provider>
  );
}
