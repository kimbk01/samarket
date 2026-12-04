"use client";



import Link from "next/link";

import { ChevronRight } from "lucide-react";

import { useRouter, usePathname } from "next/navigation";

import {

  useCallback,

  useEffect,

  useId,

  useMemo,

  useRef,

  useState,

  useSyncExternalStore,

  type CSSProperties,

  type ReactNode,

} from "react";

import { createPortal } from "react-dom";

import { useI18n } from "@/components/i18n/AppLanguageProvider";

import { getCurrentUserIdForDb, getSyncViewerUserIdForClient } from "@/lib/auth/get-current-user";

import { NotificationDeleteConfirmDialog } from "@/components/notifications/NotificationDeleteConfirmDialog";

import { InboxGroupCardList } from "@/components/notifications/InboxGroupCardList";


import {

  fetchMeNotificationSettingsSnapshot,

  invalidateMeNotificationSettingsGetFlight,

  peekMeNotificationSettingsSnapshotCached,

} from "@/lib/me/fetch-me-notification-settings-client";

import {
  scheduleNotificationSettingsSnapshotDeferred,
  scheduleStartupApiDeferred,
} from "@/lib/http/startup-api-scheduler";

import {

  fetchMeNotificationsListDeduped,

  invalidateMeNotificationsListDedupedCache,

} from "@/lib/me/fetch-me-notifications-deduped";

import {

  dispatchTier1HeaderOverlayClose,

  dispatchTier1HeaderOverlayOpen,

  TIER1_HEADER_OVERLAY_CLOSE,

} from "@/lib/layout/tier1-header-overlay-events";

import { KASAMA_NOTIFICATIONS_UPDATED } from "@/lib/notifications/notification-events";

import { prewarmInboxNotificationChatHref } from "@/lib/notifications/prewarm-inbox-notification-href";
import {
  activateNotificationDestination,
  pushNotificationDestination,
} from "@/lib/notifications/navigate-notification-destination";
import { defaultInboxFallbackHref } from "@/lib/notifications/resolve-notification-inbox-href";
import { suppressCmRoomEntryNotificationSound } from "@/lib/community-messenger/notifications/cm-participant-surface-sync";

import { resyncBadgesAfterNotificationEventsRead } from "@/lib/notifications/client/notification-events-read-resync";

import { resolveTier1HeaderBellBadgeTotal } from "@/lib/notifications/tier1-header-inbox-sync";

import {
  resolveTier1BellModalListFetchOpts,
  resolveTier1BellSurfaceFromPathname,
  type Tier1BellBadgeSurface,
} from "@/lib/notifications/resolve-tier1-bell-surface";
import { filterMemberNotificationAInboxRows } from "@/lib/notifications/badge-authority-rebuild/member-notification-a-projection";

import {
  getNotificationBadgeCountSnapshot,
  getNotificationBadgeCountServerSnapshot,
  subscribeNotificationBadgeCount,
} from "@/lib/notifications/notification-badge-count-store";
import { useLastRunSnapshot } from "@/hooks/use-last-run-snapshot";
import { updateLastRunSnapshot } from "@/lib/startup/last-run-snapshot";
import {
  hasOwnerBellOperationRows,
  OwnerBellOperationSummary,
} from "@/components/notifications/OwnerBellOperationSummary";
import { NotificationInboxEmptyState } from "@/components/notifications/NotificationInboxEmptyState";
import { NotificationBellEmptyShortcuts } from "@/components/notifications/NotificationBellEmptyShortcuts";
import { useOwnerHubBadgeBreakdownWhenEnabled } from "@/lib/chats/use-owner-hub-badge-total";
import { useOwnerLitePreferredStoreRow } from "@/lib/stores/use-owner-lite-store";
import { useRegisterOpenOverlay } from "@/lib/ui/use-register-open-overlay";
import { useOverlayHardwareBack } from "@/lib/ui/overlay-back-stack";

export type { Tier1BellBadgeSurface };

import {

  buildInboxGroupItems,

  type InboxGroupItem,

} from "@/lib/notifications/group-inbox-by-thread";

import { countUnread } from "@/lib/notifications/aggregate-inbox-summaries";

import { unlockNotificationSoundAudio } from "@/lib/notifications/notification-sound-unlock";

import { APP_MAIN_GUTTER_X_CLASS } from "@/lib/ui/app-content-layout";

import {

  computeTier1NotificationInboxPopupLayout,

  TIER1_NOTIFICATION_INBOX_MOTION_MS,

  type Tier1NotificationInboxPopupLayout,

} from "@/lib/ui/tier1-notification-inbox-motion";

import {
  TIER1_HEADER_OVERLAY_BACKDROP_CLASS,
  TIER1_HEADER_OVERLAY_SHELL_CLASS,
  tier1HeaderOverlayBackdropStateClass,
} from "@/lib/ui/tier1-header-overlay-backdrop";
import { SAM_TIER1_HEADER_ACTION_BTN_CLASS } from "@/lib/ui/tier1-header-icon";

import { Tier1HeaderBellGlyph, Tier1HeaderBellMutedGlyph } from "@/lib/ui/tier1-header-glyphs";

import {

  STORES_HOME_HEADER_ICON_BTN_CLASS,

} from "@/lib/design/stores-home-header-chrome";
import { OwnerRoutes } from "@/lib/business/owner-routes";
import { OWNER_NOTIF_GROUPS, type OwnerNotifTab } from "@/components/stores/owner/owner-notification-inbox-items";
import { fetchMeOwnerStoreNotificationsDeduped } from "@/lib/me/fetch-me-owner-store-notifications";
import { NotificationInboxRowSkeleton } from "@/components/notifications/NotificationInboxRowSkeleton";



type Row = {

  id: string;

  notification_type: string;

  title: string;

  body: string | null;

  link_url: string | null;

  is_read: boolean;

  created_at: string;

  meta?: Record<string, unknown> | null;

  domain?: string | null;

  push_kind?: string | null;

  bell_presentation_type?: import("@/lib/notifications/inbox-events-merge").BellPresentationType | null;

};



const noopSoundSubscribe = () => () => {};
/** 기기에 이미 있는 알림 설정의 소리 값(요청 없음) — 없으면 null. 원시값이라 매 렌더 같은 값이면 다시 그리지 않는다 */
const peekCachedSoundOn = (): boolean | null => {
  const snap = peekMeNotificationSettingsSnapshotCached();
  if (!snap?.ok || !snap.settings) return null;
  return snap.settings.sound_enabled !== false;
};
const serverCachedSoundOn = (): boolean | null => null;

function BellGlyph({ muted }: { muted?: boolean }) {

  return muted ? <Tier1HeaderBellMutedGlyph /> : <Tier1HeaderBellGlyph />;

}



function CloseIcon({ className }: { className?: string }) {

  return (

    <svg className={className ?? "h-5 w-5"} fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden>

      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />

    </svg>

  );

}



function SettingsGearIcon() {

  return (

    <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>

      <path

        strokeLinecap="round"

        strokeLinejoin="round"

        d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"

      />

      <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />

    </svg>

  );

}



/**

 * `/philife`·`/stores` 1단 우측 종 — 벨 기준 팝업(좌하 펼침) + 배경 딤 + 즉시 목록

 */


export function PhilifeHeaderNotificationInbox({

  tone = "default",

  deferInboxListPrefetch = false,

  triggerClassName,

  unreadBadgeClassName,

  surface: surfaceProp,

  storeId,

  pinnedSections,

  supplementalUnreadCount = 0,

}: {

  /** 녹색 배달 홈 헤더 — 흰 아이콘·delivery 뱃지 */

  tone?: "default" | "onPrimary";

  /** `/stores` cold — 목록 prefetch 는 패널 open 시. badge store TTL 재사용 */

  deferInboxListPrefetch?: boolean;

  /** 지정 시 tone 기본 버튼 클래스 대신 사용(매장 히어로 글래스 등) */

  triggerClassName?: string;

  /** 지정 시 tone 기본 unread 뱃지 클래스 대신 사용 */

  unreadBadgeClassName?: string;

  /** 미지정 시 pathname 자동 — notification_targets surface */

  surface?: Tier1BellBadgeSurface;

  /** owner_commerce_inbox surface용 매장 id */

  storeId?: string | null;

  /** @deprecated Bell sheet is single-layer; pinned nested cards removed. Kept for call-site compat. */

  pinnedSections?: ReactNode;

  /** surface badge store 외 추가 미확인 건(메신저 주요 알림 등) */

  supplementalUnreadCount?: number;

}) {

  const pathname = usePathname();

  const resolvedSurface = surfaceProp ?? resolveTier1BellSurfaceFromPathname(pathname);

  /** Modal list = Member A all unread (matches Header badge). Never pathname pushKind filter. */
  const listFetchOpts = useMemo(() => resolveTier1BellModalListFetchOpts(), []);

  /**
   * B-03 (재감사 · 설계 F3): 오너 관리자 화면 종 = 선택 매장의 오너 알림(숫자·목록).
   * 회원 A 와 섞지 않는다 — 회원 표면은 아래 회원 A 경로 그대로.
   */
  const ownerInboxStoreId =
    resolvedSurface === "owner_commerce_inbox" ? storeId?.trim() || null : null;

  const router = useRouter();

  const { t, language } = useI18n();

  const panelId = useId();

  const triggerRef = useRef<HTMLButtonElement>(null);

  const panelRef = useRef<HTMLDivElement>(null);

  const enterGenRef = useRef(0);

  const [open, setOpen] = useState(false);
  useRegisterOpenOverlay(open);

  const [visible, setVisible] = useState(false);

  const [entered, setEntered] = useState(false);

  const [layout, setLayout] = useState<Tier1NotificationInboxPopupLayout | null>(null);

  const [domReady, setDomReady] = useState(false);

  const [loading, setLoading] = useState(false);

  const [listSynced, setListSynced] = useState(false);
  const listSyncedRef = useRef(false);
  useEffect(() => {
    listSyncedRef.current = listSynced;
  }, [listSynced]);
  const openRef = useRef(false);
  /** 순서 5 E1: 패널이 닫힌 동안 알림이 바뀌었는지 — 열 때 받으므로 기록만 */
  const inboxDirtyRef = useRef(false);

  /** U-C: 목록 불러오기 실패 표시(빈 목록일 때만) + 다시 시도 */
  const [listFailed, setListFailed] = useState(false);

  const [rows, setRows] = useState<Row[]>([]);

  const [deleteBusyKey, setDeleteBusyKey] = useState<string | null>(null);

  const [pendingDelete, setPendingDelete] = useState<InboxGroupItem | null>(null);

  const pendingDeleteRef = useRef<InboxGroupItem | null>(null);

  useEffect(() => {

    pendingDeleteRef.current = pendingDelete;

  }, [pendingDelete]);

  const [ownerUnreadTotal, setOwnerUnreadTotal] = useState(0);

  /** S3(재감사 2026-11-02 · D8): 매장 종 분야 탭 — 매장 알림함과 같은 묶음(OWNER_NOTIF_GROUPS). */
  const [ownerTab, setOwnerTab] = useState<OwnerNotifTab>("all");

  /** S3: 다른 매장 안 읽음 — 종 창을 열 때 1번(내 매장마다 숫자 · 누르면 그 매장 알림함). */
  const [otherStoresUnread, setOtherStoresUnread] = useState<Array<{ store_id: string; store_name: string; unread: number }>>([]);

  /**
   * 소리 끔 그림 첫 값 = 기기 캐시(sessionStorage·메모리)의 설정 — 서버·hydration 은 null(그림 없음).
   * 설정 받기 작업은 20초 안 같은 id 면 건너뛰어진다(`startup-api-scheduler`) → 다시 붙은 종은 `loadSound` 를 못 불러
   * 소리 끔 그림이 빠졌다(남은 위험 설계 판 2 §2-A-4·§7-3-11). 모든 허브 종이 같은 부품이라 여기서 고친다. 요청 추가 없음.
   */
  const cachedSoundOn = useSyncExternalStore(noopSoundSubscribe, peekCachedSoundOn, serverCachedSoundOn);

  const [loadedSoundOn, setSoundOn] = useState<boolean | null>(null);

  const [soundLoadedByFetch, setSoundLoaded] = useState(false);

  const soundOn = loadedSoundOn ?? cachedSoundOn ?? true;

  const soundLoaded = soundLoadedByFetch || cachedSoundOn != null;

  const ownerTabRows = useMemo(() => {
    if (!ownerInboxStoreId || ownerTab === "all") return rows;
    const g = OWNER_NOTIF_GROUPS.find((x) => x.id === ownerTab);
    return g ? rows.filter((r) => g.match(r)) : rows;
  }, [rows, ownerInboxStoreId, ownerTab]);

  const ownerTabUnread = useMemo(() => {
    const out: Record<OwnerNotifTab, number> = { all: 0, new_orders: 0, cancel: 0, refund: 0, store_ops: 0 };
    if (!ownerInboxStoreId) return out;
    for (const r of rows) {
      if (r.is_read) continue;
      out.all += 1;
      for (const g of OWNER_NOTIF_GROUPS) if (g.match(r)) out[g.id] += 1;
    }
    return out;
  }, [rows, ownerInboxStoreId]);

  const grouped = useMemo(
    () => buildInboxGroupItems(ownerTabRows, language, null),
    [ownerTabRows, language]
  );

  /**
   * 알림 최종 설계 §2-1 (Owner 승인 2026-11-01 · 오전 C3 「읽음 포함」 대체): 종 = 안 읽은 알림만.
   * 읽으면 사라지고, 지난 소식은 목적지 목록(고객센터·주문 내역 등)에서 본다.
   * 사장님 매장 종도 같은 규칙(재감사 2026-11-02 S3 · D8) — 지난 알림은 「전체 보기」(매장 알림함).
   */
  const previewItems = useMemo(() => grouped.filter((item) => item.unreadCount > 0), [grouped]);

  const ownerStore = useOwnerLitePreferredStoreRow();
  const ownerHub = useOwnerHubBadgeBreakdownWhenEnabled(ownerStore != null);
  const hasOPreview = hasOwnerBellOperationRows({
    hasOwnerStore: ownerStore != null,
    orderAttention: ownerHub.orderAttention,
    inquiryAttention: ownerHub.inquiryAttention,
  });

  const hasNPreview = previewItems.length > 0;

  const rowUnread = useMemo(() => countUnread(rows), [rows]);

  const badgeCountSnap = useSyncExternalStore(
    subscribeNotificationBadgeCount,
    getNotificationBadgeCountSnapshot,
    getNotificationBadgeCountServerSnapshot
  );

  /**
   * 앱 진입 실기 F3-a (종 숫자 +1.5초): 배지 store 가 첫 값을 받기 전에는 같은 계정의 지난 실행 숫자를 보인다.
   * 표시 씨앗일 뿐 store 에 넣지 않는다(Boot 첫 조회 계약 `snap == null` 유지). store 가 한 번이라도 알리면(값·401 지움) 씨앗을 버린다.
   */
  const lastRun = useLastRunSnapshot();
  const [bellSeedDismissed, setBellSeedDismissed] = useState(false);
  useEffect(() => subscribeNotificationBadgeCount(() => setBellSeedDismissed(true)), []);
  const bellSeedTotal =
    !ownerInboxStoreId && badgeCountSnap == null && !bellSeedDismissed ? (lastRun?.bellUnread ?? null) : null;
  const memberBadgeTotalForSnapshot = !ownerInboxStoreId && badgeCountSnap != null ? badgeCountSnap.total : null;
  useEffect(() => {
    if (memberBadgeTotalForSnapshot == null) return;
    updateLastRunSnapshot({ bellUnread: memberBadgeTotalForSnapshot }, getSyncViewerUserIdForClient());
  }, [memberBadgeTotalForSnapshot]);

  const memberBellTotal = useMemo(
    () =>
      resolveTier1HeaderBellBadgeTotal({
        surface: resolvedSurface,
        badgeCountTotal: badgeCountSnap?.total ?? bellSeedTotal,
        rowUnread,
        listSynced,
        open,
        loading,
        supplementalUnreadCount,
      }),
    [
      badgeCountSnap?.total,
      bellSeedTotal,
      listSynced,
      loading,
      open,
      resolvedSurface,
      rowUnread,
      supplementalUnreadCount,
    ]
  );

  // C4: 오너 종 숫자 = 서버가 그 매장 오너 알림 전체에서 센 미읽음(`unread_total`) — 받은 목록에서 세지 않는다.
  const totalUnread = ownerInboxStoreId ? (listSynced ? ownerUnreadTotal : 0) : memberBellTotal;

  const showListLoading = loading && rows.length === 0;



  useEffect(() => {

    setDomReady(true);

  }, []);



  const updateLayout = useCallback(() => {

    const rect = triggerRef.current?.getBoundingClientRect();

    if (!rect) return;

    setLayout(computeTier1NotificationInboxPopupLayout(rect));

  }, []);



  const closePanel = useCallback(() => {
    setOpen(false);
  }, []);
  // S4 (Owner 승인 2026-11-18): 떠 있는 동안 ◁ = 이 창만 닫음(Android PopupWindow·Dialog 와 같음, 기존 닫기 재사용).
  useOverlayHardwareBack(open, closePanel);

  /** Kill overlay sync — see-all / row nav must not wait 240ms close motion. */
  const closePanelImmediate = useCallback(() => {
    enterGenRef.current += 1;
    setOpen(false);
    setEntered(false);
    setVisible(false);
  }, []);

  const openNotificationsCenter = useCallback(() => {
    closePanelImmediate();
    if (ownerInboxStoreId) {
      pushNotificationDestination(router, OwnerRoutes.notifications(ownerInboxStoreId));
      return;
    }
    pushNotificationDestination(router, "/notifications");
  }, [closePanelImmediate, ownerInboxStoreId, router]);




  useEffect(() => {

    if (open) {

      dispatchTier1HeaderOverlayOpen();

    } else {

      dispatchTier1HeaderOverlayClose();

    }

  }, [open]);



  useEffect(() => {

    const onExternalClose = () => closePanel();

    window.addEventListener(TIER1_HEADER_OVERLAY_CLOSE, onExternalClose);

    return () => window.removeEventListener(TIER1_HEADER_OVERLAY_CLOSE, onExternalClose);

  }, [closePanel]);



  useEffect(() => {

    if (!open) {

      enterGenRef.current += 1;

      setEntered(false);

      const timer = window.setTimeout(() => {

        setVisible(false);

      }, TIER1_NOTIFICATION_INBOX_MOTION_MS);

      return () => window.clearTimeout(timer);

    }



    const gen = ++enterGenRef.current;

    setVisible(true);

    updateLayout();

    let innerId = 0;

    const outerId = window.requestAnimationFrame(() => {

      innerId = window.requestAnimationFrame(() => {

        if (enterGenRef.current === gen) setEntered(true);

      });

    });

    const fallback = window.setTimeout(() => {

      if (enterGenRef.current === gen) setEntered(true);

    }, 48);

    return () => {

      window.cancelAnimationFrame(outerId);

      if (innerId) window.cancelAnimationFrame(innerId);

      window.clearTimeout(fallback);

    };

  }, [open, updateLayout]);



  const loadSound = useCallback(async () => {

    try {

      const snap = await fetchMeNotificationSettingsSnapshot();

      if (snap?.ok && snap.settings) {

        setSoundOn(snap.settings.sound_enabled !== false);

      }

    } catch {

      /* ignore */

    } finally {

      setSoundLoaded(true);

    }

  }, []);



  const loadInbox = useCallback(async (force: boolean, opts?: { silent?: boolean }) => {

    const silent = opts?.silent === true;

    if (!silent) setLoading(true);

    try {

      if (ownerInboxStoreId) {
        const { status, json } = await fetchMeOwnerStoreNotificationsDeduped(ownerInboxStoreId, {
          force,
        });
        const oj = json as { ok?: boolean; notifications?: Row[]; unread_total?: number | null };
        if (status === 401) {
          setRows([]);
          setListSynced(false);
          return;
        }
        if (!oj?.ok) {
          setListFailed(true);
          return;
        }
        setRows((oj.notifications ?? []) as Row[]);
        setOwnerUnreadTotal(Math.max(0, Math.floor(Number(oj.unread_total) || 0)));
        setListSynced(true);
        setListFailed(false);
        return;
      }

      if (force) {

        invalidateMeNotificationsListDedupedCache();

      }

      const { status, json: raw } = await fetchMeNotificationsListDeduped({
        force,
        excludeChatMessages: listFetchOpts.excludeChatMessages,
        excludeOwnerStoreCommerce: listFetchOpts.excludeOwnerStoreCommerce,
        pushKind: listFetchOpts.pushKind,
        ownerStoreId: listFetchOpts.ownerStoreId,
        // 알림 최종 설계 §2-1 (Owner 승인 2026-11-01): 회원 종 = 안 읽은 알림만. 서버 최근 80행.
        unreadOnly: true,
      });

      const j = raw as { ok?: boolean; notifications?: Row[] };

      if (status === 401) {

        setRows([]);

        setListSynced(false);

        return;

      }

      if (!j?.ok) {

        setListFailed(true);

        return;

      }

      const fetched = (j.notifications ?? []) as Row[];
      // Header Bell Modal = A_member only (always), matches badge equation consumers.
      const nextRows = filterMemberNotificationAInboxRows(fetched) as Row[];

      setRows(nextRows);

      setListSynced(true);

      setListFailed(false);

    } catch {

      /* 목록 실패 시 기존 store 배지 유지 — U-C: 실패 표시 */
      setListFailed(true);

    } finally {

      if (!silent) setLoading(false);

    }

  }, [listFetchOpts, ownerInboxStoreId]);



  useEffect(() => {
    const cancel = scheduleNotificationSettingsSnapshotDeferred(
      () => {
        void loadSound();
      },
      { source: "notification-settings-philife-inbox" }
    );
    return cancel;
  }, [loadSound]);



  useEffect(() => {

    if (deferInboxListPrefetch) return;

    const cancel = scheduleStartupApiDeferred("philife-tier1-inbox-prefetch", () => {
      void (async () => {
        const uid = getSyncViewerUserIdForClient() ?? (await getCurrentUserIdForDb());
        if (!uid) return;
        void loadInbox(false, { silent: true });
      })();
    }, { delayMs: 0 });

    return cancel;

  }, [deferInboxListPrefetch, loadInbox]);



  // Modal list is Member A always — pathname surface must NOT wipe rows without reload.
  // (Previously: surface change → setRows([]) → empty sheet with only Owner ops.)

  useEffect(() => {

    if (typeof window === "undefined") return;

    const onCustom = () => {

      invalidateMeNotificationSettingsGetFlight();

      void loadSound();

    };

    const onInbox = () => {
      /**
       * 순서 5 E1 (docs/audit/supabase-request-fanout-full-root-cause-2026-11-01.md §12):
       * 회원 종 숫자는 badge-count 만 쓴다(`resolveTier1HeaderBellBadgeTotal`) — 패널이 닫혀 있으면 목록을 받지 않고
       * 「다시 받기 필요」만 표시, 열 때 1회. 오너 매장 종은 목록으로 숫자를 세므로 그대로 받는다.
       */
      if (!openRef.current && !ownerInboxStoreId) {
        inboxDirtyRef.current = true;
        return;
      }
      void loadInbox(true, { silent: true });
    };

    window.addEventListener("kasama:user-notification-settings-changed", onCustom);

    window.addEventListener(KASAMA_NOTIFICATIONS_UPDATED, onInbox);

    return () => {

      window.removeEventListener("kasama:user-notification-settings-changed", onCustom);

      window.removeEventListener(KASAMA_NOTIFICATIONS_UPDATED, onInbox);

    };

  }, [loadInbox, loadSound, ownerInboxStoreId]);



  useEffect(() => {

    if (!visible) {

      document.body.classList.remove("overflow-hidden");

      setPendingDelete(null);

      return;

    }

    document.body.classList.add("overflow-hidden");

    return () => document.body.classList.remove("overflow-hidden");

  }, [visible]);



  useEffect(() => {

    if (!visible) return;

    updateLayout();

    const onKey = (e: KeyboardEvent) => {

      if (e.key === "Escape") closePanel();

    };

    document.addEventListener("keydown", onKey);

    window.addEventListener("resize", updateLayout);

    window.addEventListener("scroll", updateLayout, true);

    return () => {

      document.removeEventListener("keydown", onKey);

      window.removeEventListener("resize", updateLayout);

      window.removeEventListener("scroll", updateLayout, true);

    };

  }, [visible, closePanel, updateLayout]);



  useEffect(() => {
    if (!open || !ownerInboxStoreId) return;
    let cancelled = false;
    void fetch("/api/me/notifications/owner-unread-by-store", { credentials: "include", cache: "no-store" })
      .then((r) => r.json())
      .then((j: { ok?: boolean; stores?: Array<{ store_id: string; store_name: string; unread: number }> }) => {
        if (!cancelled && j.ok && Array.isArray(j.stores)) setOtherStoresUnread(j.stores);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [open, ownerInboxStoreId]);

  useEffect(() => {
    openRef.current = open;
    if (!open) return;
    inboxDirtyRef.current = false;
    // 순서 5 E1: 열 때 1회 (listSynced 변화로 다시 받지 않음 — 이전에는 첫 동기화 직후 한 번 더 받음)
    void loadInbox(true, { silent: listSyncedRef.current });
  }, [open, loadInbox]);



  /** `opened` = 행을 눌러 연 경우만 (운영자 알림 열람 기록 · 확정 설계 B-1). 밀어서 읽음은 보내지 않는다. */
  const markIdsRead = useCallback(async (ids: string[], opts?: { opened?: boolean }) => {

    if (ids.length === 0) return;

    // Optimistic: row leaves unread queue immediately (badge resync follows server).
    setRows((prev) => prev.map((x) => (ids.includes(x.id) ? { ...x, is_read: true } : x)));

    const res = await fetch("/api/me/notifications", {

      method: "PATCH",

      credentials: "include",

      headers: { "Content-Type": "application/json" },

      body: JSON.stringify(opts?.opened ? { ids, opened: true } : { ids }),

    });

    const j = (await res.json().catch(() => ({}))) as { ok?: boolean };

    if (res.ok && j?.ok) {

      if (typeof window !== "undefined") {

        window.dispatchEvent(new Event(KASAMA_NOTIFICATIONS_UPDATED));

      }

      resyncBadgesAfterNotificationEventsRead("notification_opened");

    } else {
      // Revert optimistic read on failure — do not invent destination fallback.
      setRows((prev) => prev.map((x) => (ids.includes(x.id) ? { ...x, is_read: false } : x)));
    }

  }, []);



  const onActivate = (item: InboxGroupItem) => {
    activateNotificationDestination({
      router,
      resolveInput: {
        inboxRow: {
          id: item.notification_id,
          notification_type: item.notification_type,
          link_url: item.href,
          meta: item.meta,
          push_kind: item.push_kind ?? null,
          bell_presentation_type: item.bell_presentation_type ?? null,
          event_type: item.event_type ?? null,
          campaign_type: item.campaign_type ?? null,
        },
        fallbackHref: defaultInboxFallbackHref(),
      },
      onBeforeNavigate: (resolvedHref) => {
        suppressCmRoomEntryNotificationSound(resolvedHref);
        closePanelImmediate();
        prewarmInboxNotificationChatHref(router, resolvedHref);
      },
      unreadIds: item.unreadCount > 0 ? item.ids : [],
      markRead: (ids) => markIdsRead(ids, { opened: true }),
    });
    invalidateMeNotificationsListDedupedCache();
  };



  const onItemWarm = (item: InboxGroupItem) => {

    prewarmInboxNotificationChatHref(router, item.href);

  };



  const requestDeleteGroup = useCallback((item: InboxGroupItem) => {

    setPendingDelete(item);

  }, []);



  const runDeleteGroup = useCallback(async (item: InboxGroupItem) => {

    setDeleteBusyKey(item.key);

    try {

      const res = await fetch("/api/me/notifications", {

        method: "PATCH",

        credentials: "include",

        headers: { "Content-Type": "application/json" },

        body: JSON.stringify({ delete_ids: item.ids }),

      });

      const j = (await res.json().catch(() => ({}))) as { ok?: boolean };

      if (res.ok && j?.ok) {

        setRows((prev) => {

          return prev.filter((r) => !item.ids.includes(r.id));

        });

        invalidateMeNotificationsListDedupedCache();

        void loadInbox(true, { silent: true });

        resyncBadgesAfterNotificationEventsRead("notification_opened");

        if (typeof window !== "undefined") {

          window.dispatchEvent(new Event(KASAMA_NOTIFICATIONS_UPDATED));

        }

      }

    } finally {

      setDeleteBusyKey(null);

      setPendingDelete(null);

    }

  }, [loadInbox]);



  const pendingDeleteMessage = useMemo(() => {

    if (!pendingDelete) return "";

    return pendingDelete.ids.length > 1

      ? t("notif_inbox_delete_group_confirm", { n: pendingDelete.ids.length })

      : t("notif_inbox_delete_confirm");

  }, [pendingDelete, t]);



  const popupMotionClass = entered

    ? "tier1-notification-inbox-popup--open"

    : "tier1-notification-inbox-popup--closed";

  const backdropMotionClass = tier1HeaderOverlayBackdropStateClass(entered);



  const panelStyle = useMemo((): CSSProperties | undefined => {
    if (!layout) return undefined;
    return {
      top: layout.top,
      left: layout.left,
      width: layout.width,
      height: layout.height,
      maxHeight: layout.height,
      transformOrigin: "top right",
    };
  }, [layout]);

  const closeBtnClass =
    "flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sam-fg hover:bg-sam-surface-muted active:bg-sam-pressed-surface";

  const headerIconBtnClass =
    "flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sam-fg hover:bg-sam-surface-muted active:bg-sam-pressed-surface";

  const panel =
    !domReady || !visible || !layout || !panelStyle
      ? null
      : createPortal(

          <div className={TIER1_HEADER_OVERLAY_SHELL_CLASS} role="presentation">

            <button

              type="button"

              className={`${TIER1_HEADER_OVERLAY_BACKDROP_CLASS} ${backdropMotionClass}`}

              aria-label={t("common_close")}

              onClick={closePanel}

            />

            <div

              ref={panelRef}

              id={panelId}

              style={panelStyle}

              className={`tier1-notification-inbox-popup fixed z-[1] flex min-h-0 flex-col overflow-hidden rounded-[length:var(--overlay-radius-md)] border border-[color:var(--overlay-border)] bg-[color:var(--overlay-surface)] text-[color:var(--overlay-text-primary)] shadow-[var(--overlay-elevation-2)] ${popupMotionClass}`}

              data-owner-notification-panel="1"

              data-tier1-notification-panel="1"

              role="dialog"

              aria-modal="true"

              aria-labelledby="philife-inbox-title"

            >

              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[color:var(--overlay-border)] bg-[color:var(--overlay-surface)] px-3.5 py-3">

                <div className="flex min-w-0 flex-1 items-center gap-2">

                  <h2 id="philife-inbox-title" className="min-w-0 truncate text-[length:var(--overlay-title-2-size)] font-semibold leading-none text-[color:var(--overlay-text-primary)]">

                    {t("notif_tier1_sheet_title")}

                  </h2>

                  {totalUnread > 0 ? (

                    <span className="inline-flex min-w-[1.25rem] items-center justify-center rounded-full bg-sam-danger px-1.5 py-0.5 text-[11px] font-bold leading-none text-sam-on-primary tabular-nums">

                      {totalUnread > 99 ? "99+" : totalUnread}

                    </span>

                  ) : null}

                </div>

                <div className="flex shrink-0 items-center gap-0.5">

                  <Link

                    href={ownerInboxStoreId ? OwnerRoutes.notificationSettings(ownerInboxStoreId) : "/mypage/section/settings/notifications"}

                    onClick={closePanel}

                    className={headerIconBtnClass}

                    aria-label={t("notif_tier1_to_settings")}

                  >

                    <SettingsGearIcon />

                  </Link>

                  <button

                    type="button"

                    onClick={closePanel}

                    className={closeBtnClass}

                    aria-label={t("common_close")}

                  >

                    <CloseIcon />

                  </button>

                </div>

              </div>



              <div className={`flex min-h-0 flex-1 flex-col bg-[color:var(--overlay-surface)] ${APP_MAIN_GUTTER_X_CLASS}`}>
                <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-2">
                {ownerInboxStoreId ? (
                  <div className="mb-2 flex flex-wrap gap-1.5" role="tablist" aria-label={t("notif_tier1_sheet_title")} data-owner-bell-tabs="1">
                    {(["all", ...OWNER_NOTIF_GROUPS.map((g) => g.id)] as OwnerNotifTab[]).map((id) => {
                      const label =
                        id === "all" ? t("store_owner_notif_tab_all") : t(OWNER_NOTIF_GROUPS.find((g) => g.id === id)!.labelKey);
                      const n = ownerTabUnread[id];
                      return (
                        <button
                          key={id}
                          type="button"
                          role="tab"
                          aria-selected={ownerTab === id}
                          onClick={() => setOwnerTab(id)}
                          className={`inline-flex min-h-8 items-center gap-1 rounded-full border px-3 text-[13px] font-semibold ${
                            ownerTab === id
                              ? "border-sam-fg bg-sam-fg text-sam-on-primary"
                              : "border-sam-border bg-sam-surface text-sam-fg active:bg-sam-pressed-surface"
                          }`}
                        >
                          {label}
                          {n > 0 ? <span className="tabular-nums">{n > 99 ? "99+" : n}</span> : null}
                        </button>
                      );
                    })}
                  </div>
                ) : null}
                {ownerInboxStoreId && otherStoresUnread.some((x) => x.store_id !== ownerInboxStoreId && x.unread > 0) ? (
                  <div className="mb-2 space-y-1" data-owner-bell-other-stores="1">
                    {otherStoresUnread
                      .filter((x) => x.store_id !== ownerInboxStoreId && x.unread > 0)
                      .map((x) => (
                        <button
                          key={x.store_id}
                          type="button"
                          onClick={() => {
                            closePanelImmediate();
                            pushNotificationDestination(router, OwnerRoutes.notifications(x.store_id));
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-ui-rect border border-sam-border bg-sam-app px-3 py-2 text-left text-[13px] text-sam-fg active:bg-sam-pressed-surface"
                        >
                          <span className="min-w-0 truncate">
                            {t("notif_owner_other_store_unread", { store: x.store_name || t("notify_commerce_store_fallback"), n: x.unread })}
                          </span>
                          <ChevronRight className="h-4 w-4 shrink-0" strokeWidth={2.5} aria-hidden />
                        </button>
                      ))}
                  </div>
                ) : null}
                {showListLoading ? (
                  <NotificationInboxRowSkeleton label={t("common_loading")} />
                ) : listFailed && rows.length === 0 ? (
                  <div className="flex flex-col items-center gap-3 px-2 py-6">
                    <p className="text-center text-[13px] leading-snug text-sam-muted">
                      {t("notif_inbox_error_failed")}
                    </p>
                    <button
                      type="button"
                      onClick={() => void loadInbox(true)}
                      className="flex min-h-11 items-center justify-center rounded-ui-rect border border-sam-border bg-sam-surface px-4 text-[14px] font-semibold text-sam-fg active:bg-sam-pressed-surface"
                    >
                      {t("common_retry")}
                    </button>
                  </div>
                ) : (
                  <>
                    {hasNPreview ? (
                      <InboxGroupCardList
                        items={previewItems}
                        summaryOnly
                        emptyLabel={t("notif_tier1_empty")}
                        onItemWarm={onItemWarm}
                        onActivate={(item) => onActivate(item)}
                        showDestinationHint={!ownerInboxStoreId}
                        onSwipeRead={(item) => void markIdsRead(item.ids)}
                      />
                    ) : ownerInboxStoreId ? (
                      <NotificationInboxEmptyState kind={grouped.length > 0 ? "all_read" : "empty"} />
                    ) : (
                      <NotificationBellEmptyShortcuts onNavigate={closePanelImmediate} />
                    )}
                    {hasOPreview ? (
                      <OwnerBellOperationSummary
                        onNavigate={closePanel}
                        compact
                        className={hasNPreview ? "mt-2" : "mt-1"}
                      />
                    ) : null}
                  </>
                )}
                </div>
              </div>



              {ownerInboxStoreId ? (
              <div className="flex shrink-0 border-t border-sam-border/55 px-3 py-3">
                <button
                  type="button"
                  onClick={() => openNotificationsCenter()}
                  className="flex w-full items-center justify-center gap-1 rounded-ui-rect border border-sam-primary bg-sam-surface px-3 py-2.5 text-[14px] font-semibold text-sam-primary transition active:bg-sam-primary-soft"
                >
                  <span>{t("notif_tier1_see_all")}</span>
                  <ChevronRight className="h-4 w-4 shrink-0" strokeWidth={2.5} aria-hidden />
                </button>
              </div>
              ) : null}

            </div>

          </div>,

          document.body

        );



  return (

    <div className="inline-flex shrink-0 items-center">

      <button

        ref={triggerRef}

        type="button"

        data-owner-notification-bell="1"

        data-tier1-notification-bell="1"

        onClick={() => {
          unlockNotificationSoundAudio();
          // 알림 최종 설계 §2-5: 휴대폰 회원 종 = 전체 화면 알림(/notifications). 데스크톱·오너 매장 종 = 패널.
          if (!ownerInboxStoreId && isPhoneViewportForBell()) {
            pushNotificationDestination(router, "/notifications");
            return;
          }
          setOpen((v) => !v);
        }}

        className={
          triggerClassName ??
          (tone === "onPrimary"
            ? STORES_HOME_HEADER_ICON_BTN_CLASS
            : `${SAM_TIER1_HEADER_ACTION_BTN_CLASS} relative`)
        }

        aria-haspopup="dialog"

        aria-expanded={open || visible}

        aria-controls={visible ? panelId : undefined}

        aria-label={t("common_notifications")}

      >

        <span className={soundLoaded && !soundOn ? "opacity-70" : ""}>

          <BellGlyph muted={soundLoaded && !soundOn} />

        </span>

        {totalUnread > 0 ? (

          <span

            /** 헤더 SSOT — 알림 배지는 톤과 상관없이 한 모양·한 자리 (배달 헤더도 다른 허브와 같음) */
            className={
              unreadBadgeClassName ??
              "absolute right-0.5 top-0.5 flex h-[16px] min-w-[16px] items-center justify-center rounded-full bg-sam-danger px-0.5 text-[9px] font-bold leading-none text-sam-on-primary"
            }

            aria-hidden

          >

            {totalUnread > 99 ? "99+" : totalUnread}

          </span>

        ) : null}

      </button>

      {panel}

      {domReady ? (

        <NotificationDeleteConfirmDialog

          open={pendingDelete != null}

          message={pendingDeleteMessage}

          cancelLabel={t("notif_inbox_delete_dialog_cancel")}

          confirmLabel={t("common_delete")}

          busy={pendingDelete != null && deleteBusyKey === pendingDelete.key}

          onCancel={() => setPendingDelete(null)}

          onConfirm={() => {

            const item = pendingDeleteRef.current;

            if (item) void runDeleteGroup(item);

          }}

        />

      ) : null}

    </div>

  );

}

/** 알림 최종 설계 §2-5 — 휴대폰 폭(768px 미만)이면 종을 전체 화면으로 연다. */
function isPhoneViewportForBell(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(max-width: 767px)").matches;
}
