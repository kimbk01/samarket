"use client";

/** 방 메시지·메타 Realtime 은 시청자당 단일 `global-messenger:bundle` 채널(`useCommunityMessengerRoomRealtime`)로 수신·`room_id` 로만 분배한다. */

import { withSeedViewerChatRestriction } from "@/lib/community-messenger/room/messenger-room-chat-unavailable";
import { translateCmUi } from "@/lib/community-messenger/cm-ui-translate";
import { roomHasOutboundAwaitingRead } from "@/lib/community-messenger/room/messenger-outbound-read-state";
import { usePathname, useRouter } from "next/navigation";
import { redirectResourceAccessDenied } from "@/lib/auth/resource-access-denied-flow";
import { useMessengerRoomUrlSearchParams } from "@/lib/community-messenger/room/use-messenger-room-url-search-params";
import { noteR2M11Phase1SeedReady } from "@/lib/community-messenger/room/cm-room-r2-m11-suspense-release";
import { noteR2M11BPhase1SeedReady } from "@/lib/community-messenger/room/cm-room-r2-m11b-breakdown";
import { noteTradeChatRoomSnapshotReadyForShellBreakdown } from "@/lib/trade/trade-chat-room-shell-breakdown-perf";
import {
  beginTradePhase1Breakdown,
  endTradePhase1BreakdownSection,
  finalizeTradePhase1Breakdown,
  isTradePhase1EntryLightPass,
  noteTradePhase1InitialMessageCount,
  noteTradePhase1LargeArrayCount,
  noteTradePhase1MemoWorkMs,
} from "@/lib/trade/trade-chat-room-phase1-breakdown-perf";
import {
  type ChangeEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { startCommunityMessengerCallTone, type CallToneController } from "@/lib/community-messenger/call-feedback-sound";
import { messengerUserIdsEqual } from "@/lib/community-messenger/messenger-user-id";
import { MESSENGER_CALL_USER_MSG } from "@/lib/community-messenger/messenger-call-user-messages";
import { showMessengerSnackbar } from "@/lib/community-messenger/stores/messenger-snackbar-store";
import { useMessengerRoomRealtimeMessageIngest } from "@/lib/community-messenger/room/use-messenger-room-realtime-message-ingest";
import { useMessengerRoomTimelineInitialLoadComplete } from "@/lib/community-messenger/room/use-messenger-room-timeline-initial-load";
import {
  useMessengerRoomTimelineBootstrapFailure,
  type TimelineBootstrapOutcomePayload,
} from "@/lib/community-messenger/room/use-messenger-room-timeline-bootstrap-failure";
import {
  useMessengerRoomOpenMarkReadEffect,
  type MessengerRoomOpenMarkReadPhaseRef,
} from "@/lib/community-messenger/room/use-messenger-room-open-mark-read-effect";
import {
  clearMessengerRealtimeLocalUnreadForRoom,
  setMessengerRealtimeFocusedRoomId,
} from "@/lib/community-messenger/realtime/messenger-realtime-client-activity-ref";
import {
  COMMUNITY_MESSENGER_ROOM_BOOTSTRAP_MEMBER_CAP,
  COMMUNITY_MESSENGER_ROOM_BOOTSTRAP_MESSAGE_LIMIT,
  type CommunityMessengerMessage,
  type CommunityMessengerMessageActionOpenState,
  type CommunityMessengerProfileLite,
  type CommunityMessengerRoomSnapshot,
} from "@/lib/community-messenger/types";
import { communityMessengerRoomMembersPath } from "@/lib/community-messenger/messenger-room-bootstrap";
import { buildClientShellPlaceholderSnapshot } from "@/lib/community-messenger/room/client-shell-placeholder-snapshot";
import {
  isMessengerRoomBootstrapReadySnapshot,
  pickAuthoritativeMessengerRoomSnapshot,
} from "@/lib/community-messenger/room/messenger-room-initial-snapshot-authority";
import {
  createSeededSilentRefreshHold,
  type SeededSilentHoldSignal,
  type SeededSilentRefreshHold,
} from "@/lib/community-messenger/room/seeded-silent-refresh-hold";
import { isMessengerRoomTimelineBootstrapSeedComplete } from "@/lib/community-messenger/room/messenger-room-timeline-hydration";
import {
  patchRoomPeerReadReceiptInSnapshotCache,
  peekRoomSnapshot,
  primeHotRoomSnapshot,
  primeRoomSnapshot, clearRoomLeftLocally
} from "@/lib/community-messenger/room-snapshot-cache";
import { CM_CLUSTER_GAP_MS } from "@/lib/community-messenger/room/messenger-room-ui-constants";
import { cmReadUiLog } from "@/lib/community-messenger/read/cm-read-ui-log";
import { cmRtReadSyncLog } from "@/lib/community-messenger/read/cm-rt-read-sync-log";
import {
  applyPeerReadReceiptRealtimePatch,
  shouldAdvancePeerReadReceiptCursor,
} from "@/lib/community-messenger/room/messenger-peer-read-cursor-guard";
import {
  createMessengerRoomBootstrapRefresh,
  forgetMessengerRoomClientBootstrapFlights,
} from "@/lib/community-messenger/room/messenger-room-bootstrap-refresh";
import { clearCmBootstrapDebounceForRoom } from "@/lib/community-messenger/room/cm-bootstrap-orchestration";
import {
  useMessengerRoomBootstrapLifecycle,
  type MessengerRoomBootstrapRefreshFn,
} from "@/lib/community-messenger/room/use-messenger-room-bootstrap-lifecycle";
import {
  clearCmRoomForegroundBootstrapLock,
  consumeForegroundBootstrapReuseSkip,
} from "@/lib/community-messenger/room/cm-room-bootstrap-lock";
import {
  communityMessengerRoomBootstrapPath,
  parseCommunityMessengerRoomSnapshotResponse,
} from "@/lib/community-messenger/messenger-room-bootstrap";
import { captureMessengerRoomEntryUnread } from "@/lib/community-messenger/room/messenger-room-entry-unread-snapshot";
import { useMessengerRoomUrlSyncEffects } from "@/lib/community-messenger/room/use-messenger-room-url-sync-effects";
import { CM_ROOM_EMPTY_VIRTUALIZER_STUB } from "@/lib/community-messenger/room/cm-room-empty-virtualizer-stub";
import { finalizeStoreOrderChatDisplayMessages } from "@/lib/store-order-chat/collapse-duplicate-order-summaries";
import type { MessengerRoomTimelineVirtualizer } from "@/lib/community-messenger/room/use-messenger-room-phase1-timeline-heavy";
import { useMessengerRoomDerivedMessageLists } from "@/lib/community-messenger/room/use-messenger-room-derived-message-lists";
import type { ChatRoom } from "@/lib/types/chat";
import { useNotificationSurfaceCommunityMessengerRoom } from "@/lib/ui/use-notification-surface-explicit-chat-rooms";
import { BOTTOM_NAV_STACK_ABOVE_CLASS } from "@/lib/main-menu/bottom-nav-config";
import {
  COMMUNITY_MESSENGER_PREFERENCE_EVENT,
  readCommunityMessengerLocalSettings,
} from "@/lib/community-messenger/preferences";
import { fetchChatRoomDetailApi } from "@/lib/chats/fetch-chat-room-detail-api";
import { useMessengerRoomUiStore } from "@/lib/community-messenger/stores/messenger-room-ui-store";
import { logClientPerf } from "@/lib/performance/samarket-perf";
import {
  recordRouteEntryElapsedMetric,
  recordRouteEntryElapsedMetricOnce,
  recordRouteEntryMetric,
} from "@/lib/runtime/samarket-runtime-debug";
import {
  attachMessengerRoomEntryHydrationSchedulerSurface,
  cancelMessengerRoomEntryHydration,
} from "@/lib/community-messenger/background-hydration-scheduler";
import {
  ensureCmRoomEntryRouteT0,
  resetCmRoomEntryTraceSession,
} from "@/lib/community-messenger/room/cm-room-entry-instrumentation";
import { entryTimingT0 } from "@/lib/community-messenger/room/cm-room-entry-timing";
import { resetCmRoomR5TimelineMountInstrumentation } from "@/lib/community-messenger/room/cm-room-r5-timeline-mount-instrumentation";
import {
  noteCmRoomR6HeavyHostMount,
  noteCmRoomR6VirtualizerReady,
  recordCmRoomDomFirstMessageVisible,
  scheduleCmRoomTimelineHeavyReadyAfterDom,
  resetCmRoomR6DisplayReadyInstrumentation,
} from "@/lib/community-messenger/room/cm-room-r6-display-ready-instrumentation";
import {
  CM_ROOM_ENTRY_SEED_PAINT_ROW_CAP,
  noteCmRoomR7Phase1SeedAvailable,
  noteCmRoomR7RoomOpen,
  resetCmRoomR7FirstRowCommitInstrumentation,
} from "@/lib/community-messenger/room/cm-room-r7-first-row-commit-instrumentation";
import { beginCmRoomEntryPriorityMode, endCmRoomEntryPriorityMode } from "@/lib/community-messenger/room/cm-room-entry-priority-mode";
import {
  isCmRoomEntryShellFirstPass,
  subscribeCmRoomEntryShellFirstPass,
} from "@/lib/community-messenger/room/cm-room-entry-shell-first-pass";
import { consumeCommunityMessengerRoomNavTap } from "@/lib/community-messenger/room-nav-timing";
import { isDevSafeMode } from "@/lib/dev/is-dev-safe-mode";
import { acquireCommunityMessengerReadAckBroadcast } from "@/lib/community-messenger/realtime/cm-read-ack-broadcast-client";
import { useMessengerRoomBumpBroadcastSubscription } from "@/lib/community-messenger/room/use-messenger-room-bump-broadcast-subscription";
import { useMessengerRoomFriendshipSync } from "@/lib/community-messenger/room/use-messenger-room-friendship-sync";
import { useMessengerRoomCanonicalRouteReplaceEffect } from "@/lib/community-messenger/room/use-messenger-room-canonical-route-effect";
import { useMessengerRoomLocalIndexedDbSnapshot } from "@/lib/community-messenger/room/use-messenger-room-local-indexed-db-snapshot";
import {
  useMessengerRoomPhase1MonitorFlushOnRoomUnmount,
  useMessengerRoomPhase1SilentBootstrapThrottleCleanup,
  useMessengerRoomPhase1ViewerBootstrapDedupSync,
} from "@/lib/community-messenger/room/use-messenger-room-phase1-bootstrap-aux-effects";
import { useMessengerRoomRemoteCatchup } from "@/lib/community-messenger/room/use-messenger-room-remote-catchup";
import { useMessengerRoomLoadOlderMessagesFetch } from "@/lib/community-messenger/room/use-messenger-room-load-older-messages-fetch";
import { useMessengerRoomLoadOlderMessagesIntersection } from "@/lib/community-messenger/room/use-messenger-room-load-older-messages-intersection";
import { useMessengerRoomEagerOlderHistoryHydration } from "@/lib/community-messenger/room/use-messenger-room-eager-older-history-hydration";
import { useMessengerRoomReaderScrollBottom } from "@/lib/community-messenger/room/use-messenger-room-reader-scroll-bottom";
import { roomMessagesTimelineFingerprint } from "@/lib/community-messenger/room/messenger-room-timeline-paint-model";
import { useMessengerRoomReaderScrollRoomLifecycle } from "@/lib/community-messenger/room/use-messenger-room-reader-scroll-room-lifecycle";
import { useMessengerPendingRowSeqRef } from "@/lib/community-messenger/room/messenger-pending-row-seq";
import { useMessengerRoomVisibilityBusCatchup } from "@/lib/community-messenger/room/use-messenger-room-visibility-bus-catchup";
import {
  onCommunityMessengerBusEvent,
  postCommunityMessengerBusEvent,
} from "@/lib/community-messenger/multi-tab-bus";
import { callStubHiddenKeys } from "@/lib/community-messenger/call-event-message";
import {
  patchMessengerRoomReadSnapshotRuntime,
  patchMessengerRoomSnapshotRuntime,
} from "@/lib/community-messenger/realtime/messenger-realtime-snapshot-runtime";
import {
  seedMessengerRealtimeFromRoomSnapshot,
  setActiveMessengerRealtimeRoom,
  applyIncomingMessageEvent,
  getMessengerRealtimeRoomMessages,
  normalizeMessengerRealtimeRoomId,
  useMessengerRealtimeStore,
} from "@/lib/community-messenger/stores/messenger-realtime-store";
import {
  BackIcon,
  communityMessengerMemberAvatar,
  communityMessengerMessageSearchText,
  communityMessengerVoiceAudioSrc,
  extractHttpUrls,
  FileIcon,
  formatDuration,
  formatFileMeta,
  formatParticipantStatus,
  formatRoomCallStatus,
  formatTime,
  formatVoiceRecordTenThousandths,
  getLatestCallStubForSession,
  looksLikeDirectImageUrl,
  mergeRoomMessages,
  MicHoldIcon,
  MoreIcon,
  PlusIcon,
  SendPlaneIcon,
  SendVoiceArrowIcon,
  TrashVoiceIcon,
  VideoCallIcon,
  VoiceCallIcon,
  VoiceRecordingLiveWaveform,
  ViberChatBubble,
} from "@/components/community-messenger/room/community-messenger-room-helpers";
import { mergePrimedTimelineSeedIntoExisting } from "@/lib/community-messenger/room/merge-primed-timeline-seed";
import {
  peekMessengerRoomReturnHistory,
  peekMessengerRoomScrollPosition,
} from "@/lib/community-messenger/room/messenger-room-scroll-position-store";
import { decideMessengerRoomReturnEntry } from "@/lib/community-messenger/room/messenger-room-return-entry";

import { MESSENGER_ROOM_BOOTSTRAP_DEBOUNCE_MS } from "@/lib/community-messenger/messenger-latency-config";

/** 입장 직후 여러 경로가 동시에 `refresh(true)` 를 열 때 silent bootstrap GET 을 한 번으로 합류 */
const ROOM_ENTRY_SILENT_REFRESH_BURST_MS = 500;
/** 채팅 P0-1: 무거운 부착 전 빈 목록 — 고정 참조(렌더마다 새 `[]` 이면 받는 쪽 memo 가 깨진다) */
const CM_ROOM_EMPTY_MESSAGE_LIST: Array<CommunityMessengerMessage & { pending?: boolean }> = [];
const ROOM_ENTRY_SILENT_REFRESH_DEBOUNCE_MS = MESSENGER_ROOM_BOOTSTRAP_DEBOUNCE_MS;

function pushCmR8PerfEvent(roomId: string, event: string, payload: Record<string, unknown>): void {
  if (typeof window === "undefined") return;
  const id = roomId.trim();
  if (!id) return;
  const t0 = entryTimingT0();
  const tMs = t0 > 0 && typeof performance !== "undefined" ? Math.round(performance.now() - t0) : null;
  const row = {
    event,
    room_id_suffix: id.length <= 8 ? id : id.slice(-8),
    t_ms: tMs,
    ...payload,
  };
  const bag = window.__cmPerfEvents ?? [];
  bag.push(row);
  window.__cmPerfEvents = bag;
  // eslint-disable-next-line no-console -- R8 seed/bootstrap row path trace
  console.log("[cm-room-r8-seed-path]", JSON.stringify(row));
}

function resolveMessengerRoomInitialSnapshot(
  roomId: string,
  initialViewerId: string,
  initialServerSnapshot: CommunityMessengerRoomSnapshot | null
): CommunityMessengerRoomSnapshot | null {
  return pickAuthoritativeMessengerRoomSnapshot({
    roomId,
    viewerUserId: initialViewerId,
    serverSnapshot: initialServerSnapshot,
  });
}

export type MessengerRoomClientPhase1Props = {
  roomId: string;
  initialCallAction?: string;
  initialCallSessionId?: string;
  initialServerSnapshot?: CommunityMessengerRoomSnapshot | null;
  initialViewerUserId?: string | null;
};

export function useMessengerRoomClientPhase1({
  roomId,
  initialCallAction,
  initialCallSessionId,
  initialServerSnapshot = null,
  initialViewerUserId = null,
}: MessengerRoomClientPhase1Props) {
  recordRouteEntryElapsedMetricOnce("messenger_room_entry", "useMessengerRoomClientPhase1_init_ms");
  recordRouteEntryElapsedMetricOnce("messenger_room_entry", "phase1_start_ms");
  const phase1PerfTrack = beginTradePhase1Breakdown();
  const [, bumpShellFirstPass] = useState(0);
  useEffect(() => subscribeCmRoomEntryShellFirstPass(() => bumpShellFirstPass((n) => n + 1)), []);
  const phase1EntryLightPass = isTradePhase1EntryLightPass() || isCmRoomEntryShellFirstPass();
  const fromPropViewer = typeof initialViewerUserId === "string" ? initialViewerUserId.trim() : "";
  const fromServerViewer = initialServerSnapshot?.viewerUserId?.trim() ?? "";
  const initialViewerId = fromPropViewer || fromServerViewer;
  /** placeholder 전용: 값이 없으면 `undefined` 로 두어 빈 문자열과 구분(스냅샷 필드는 빈 문자열로 저장). */
  const viewerIdForPlaceholder = fromPropViewer || fromServerViewer || undefined;
  const { t, tt } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useMessengerRoomUrlSearchParams();
  /** 같은 방에 머문 채 전역 배너에서 수락할 때도 반응하도록 URL 을 구독한다(RSC initial props 만으론 갱신이 안 될 수 있음). */
  const callActionFromUrl = searchParams.get("callAction") ?? initialCallAction ?? undefined;
  const sessionIdFromUrl = searchParams.get("sessionId") ?? initialCallSessionId ?? undefined;
  const contextMetaFromUrlHandledRef = useRef(false);
  /** 뷰포트·하단 체류 조건 충족 시 `mark_read` — unread 0 이어도 상대 신규 메시지가 오면 읽음 커서만 진행(상대 읽음 표시) */
  const roomOpenMarkReadRef = useRef<MessengerRoomOpenMarkReadPhaseRef["current"]>({
    roomId: null,
    phase: "idle",
  });
  const sheetInfoFromUrlHandledRef = useRef(false);
  const autoHandledSessionRef = useRef<string | null>(null);
  const autoAcceptInFlightRef = useRef<string | null>(null);
  /** PR-1 재검토: 보내는 중 행 순번은 앱 전체 하나(화면마다 0부터 다시 시작하면 tempId 가 겹침) */
  const pendingMessageIdRef = useMessengerPendingRowSeqRef();
  const loadedRef = useRef((() => {
    const cached = peekRoomSnapshot(roomId, initialViewerId || undefined);
    if (isMessengerRoomBootstrapReadySnapshot(cached)) return true;
    if (isMessengerRoomBootstrapReadySnapshot(initialServerSnapshot)) return true;
    return false;
  })());
  /** RSC가 `membersDeferred` 부트스트랩을 내렸으면 사일런트 갱신 시 전원 멤버 프로필을 다시 끌어오지 않음 */
  const deferredMemberBootstrapRef = useRef(Boolean(initialServerSnapshot?.membersDeferred));
  const silentRoomRefreshBusyRef = useRef(false);
  const silentRoomRefreshAgainRef = useRef(false);
  const silentBootstrapThrottleCoalesceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const swrDeferredBootstrapTimerRef = useRef<number | null>(null);
  const viewerBootstrapDedupRef = useRef(initialViewerId);
  /** 발신 다이얼 `router.push` 연타 방지 — ref 는 동기 연타, state 는 버튼 비활성 표시 */
  const outgoingDialSyncGuardRef = useRef(false);
  const [outgoingDialLocked, setOutgoingDialLocked] = useState(false);
  const messageEndRef = useRef<HTMLDivElement | null>(null);
  const messagesViewportRef = useRef<HTMLDivElement | null>(null);
  const messageLongPressTimerRef = useRef<number | null>(null);
  const messageLongPressItemRef = useRef<(CommunityMessengerMessage & { pending?: boolean }) | null>(null);
  const groupNoticeSectionRef = useRef<HTMLDivElement | null>(null);
  const groupPermissionsSectionRef = useRef<HTMLDivElement | null>(null);
  const groupHistorySectionRef = useRef<HTMLDivElement | null>(null);
  /** 서버 부트스트랩(`bootstrap` GET)과 동일한 초기 메시지 윈도 — 그만큼이면 더 있을 수 있음 */
  const CM_SNAPSHOT_FIRST_PAGE = COMMUNITY_MESSENGER_ROOM_BOOTSTRAP_MESSAGE_LIMIT;
  const olderMessagesExhaustedRef = useRef(false);
  const topOlderSentinelRef = useRef<HTMLDivElement | null>(null);
  const loadOlderMessagesRef = useRef<() => void>(() => {});
  const chatVirtualizerRef = useRef<{
    scrollOffset?: number;
    scrollToOffset?: (offset: number, options?: { align?: "start" | "center" | "end" | "auto" }) => void;
  } | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const stickToBottomRef = useRef(true);
  /** 상대 Realtime INSERT 직후 `mark_read` 가시 비율 완화 — @see useMessengerRoomOpenMarkReadEffect */
  const peerTailMarkReadHintRef = useRef<string | null>(null);
  /** 방 전환 시 이전 방 꼬리 힌트가 남지 않게 */
  useEffect(() => {
    peerTailMarkReadHintRef.current = null;
  }, [roomId]);
  /** 서버+클라 이중 bump 가 같은 틱에 오면 catch-up 을 한 번만 돌린다 */
  const remoteBumpCatchUpRafRef = useRef<number | null>(null);
  /** canonical·raw 채널 이중 발행 시 동일 페이로드로 catch-up 이 두 번 도는 것 방지 */
  const lastRemoteBumpDedupeRef = useRef<string>("");
  const [hasMoreOlderMessages, setHasMoreOlderMessages] = useState(false);
  const hasMoreOlderMessagesRef = useRef(false);
  const [loadingOlderMessages, setLoadingOlderMessages] = useState(false);
  const [timelineHighlightMessageId, setTimelineHighlightMessageId] = useState<string | null>(null);
  const timelineHighlightTimerRef = useRef<number | null>(null);
  const urlDeepLinkMessageHandledRef = useRef<string>("");
  let initialSnapshotResolved: CommunityMessengerRoomSnapshot | null = null;
  const [snapshot, setSnapshot] = useState<CommunityMessengerRoomSnapshot | null>(() => {
    /** `peekHotRoomSnapshot` 제외: 방 이탈 후 새 메시지가 와도 hot 이 갱신되지 않아, 배지로 재입장 시 옛 타임라인이 먼저 깔리는 문제가 난다. */
    const prepared = resolveMessengerRoomInitialSnapshot(roomId, initialViewerId, initialServerSnapshot);
    const resolved = prepared ?? buildClientShellPlaceholderSnapshot(roomId, viewerIdForPlaceholder);
    initialSnapshotResolved = resolved;
    recordRouteEntryElapsedMetric("messenger_room_entry", "phase1_snapshot_prepare_ms");
    if (phase1PerfTrack) {
      noteTradePhase1InitialMessageCount(resolved.messages?.length ?? 0);
      noteTradePhase1LargeArrayCount(
        Math.max(resolved.messages?.length ?? 0, resolved.members?.length ?? 0)
      );
    }
    return resolved;
  });
  if (phase1PerfTrack) endTradePhase1BreakdownSection("bootstrap_normalize");
  /** DB `community_messenger_messages.room_id` — URL id(거래·레거시)와 다를 수 있어 Realtime 필터는 이 값을 쓴다. */
  const streamRoomId = useMemo(() => {
    const c =
      snapshot?.room?.id?.trim() ||
      initialServerSnapshot?.room?.id?.trim();
    const r = String(roomId ?? "").trim();
    return (c || r).trim();
  }, [snapshot?.room?.id, initialServerSnapshot?.room?.id, roomId]);
  if (phase1PerfTrack) endTradePhase1BreakdownSection("unread_state_init");

  useLayoutEffect(() => {
    const rid = String(roomId ?? "").trim();
    if (!rid || !snapshot) return;
    noteR2M11Phase1SeedReady(rid);
    noteR2M11BPhase1SeedReady(rid);
    noteTradeChatRoomSnapshotReadyForShellBreakdown();
  }, [roomId, snapshot?.room.id]);

  /** dynamic import·슬라이드·BootstrapGate — props 시드가 placeholder 보다 풍부하면 즉시 승격(빈 타임라인 포함) */
  useLayoutEffect(() => {
    const seeded = initialServerSnapshot;
    if (!seeded || seeded.clientShellPlaceholder) return;
    const msgCount = seeded.messages?.length ?? 0;
    const rid = String(seeded.room.id ?? roomId ?? "").trim();
    if (rid) {
      primeRoomSnapshot(rid, seeded);
    }
    setSnapshot((prev) => {
      if (!prev || prev.clientShellPlaceholder) return seeded;
      if (msgCount <= 0) return withSeedViewerChatRestriction(prev, seeded);
      if (!isMessengerRoomTimelineBootstrapSeedComplete(prev)) return seeded;
      if ((prev.messages?.length ?? 0) >= msgCount) return withSeedViewerChatRestriction(prev, seeded);
      return seeded;
    });
    setRoomMessages((prev) => {
      if (msgCount <= 0) return prev;
      return mergeRoomMessages(
        prev,
        seeded.messages as Array<CommunityMessengerMessage & { pending?: boolean }>
      );
    });
  }, [initialServerSnapshot, roomId]);

  useEffect(() => {
    if (isCmRoomEntryShellFirstPass()) return;
    const id = streamRoomId.trim();
    if (!id) return;
    clearMessengerRealtimeLocalUnreadForRoom(id);
    setMessengerRealtimeFocusedRoomId(id);
    return () => {
      setMessengerRealtimeFocusedRoomId(null);
    };
  }, [streamRoomId, phase1EntryLightPass]);

  const [roomMessages, setRoomMessages] = useState<Array<CommunityMessengerMessage & { pending?: boolean }>>(() => {
    const seedBase = (initialSnapshotResolved?.messages as Array<CommunityMessengerMessage & { pending?: boolean }>) ?? [];
    const rid = roomId.trim();
    /**
     * D4 (Owner 「D4 진행」 2026-11-09): 「뒤로 돌아옴」이고 읽던 위치가 있으면, 나갈 때 불러와 있던 메시지를 같이 깐다 —
     * 읽던 메시지가 최신 분량 밖(위로 불러와 읽던 중)이어도 첫 그림부터 그 메시지가 있어 바로 그 자리로 진입한다.
     * 네트워크 요청 없음. 판정은 여기서 1번(`decideMessengerRoomReturnEntry`), 스크롤 진입 단계가 같은 값을 읽는다.
     */
    let base = seedBase;
    if (rid && decideMessengerRoomReturnEntry(rid)) {
      const persisted = peekMessengerRoomScrollPosition(rid);
      const history = persisted && !persisted.stickToBottom ? peekMessengerRoomReturnHistory(rid) : null;
      if (history && history.length > 0) {
        base = mergeRoomMessages(seedBase, history as Array<CommunityMessengerMessage & { pending?: boolean }>);
      }
    }
    if (!rid || isCmRoomEntryShellFirstPass()) return base;
    const live = getMessengerRealtimeRoomMessages(rid);
    if (live.length === 0) return base;
    return mergeRoomMessages(base, live);
  });

  useEffect(() => {
    if (isCmRoomEntryShellFirstPass()) return;
    const rid = roomId.trim();
    if (!rid) return;
    const live = getMessengerRealtimeRoomMessages(rid);
    if (live.length <= 0) return;
    setRoomMessages((prev) => mergeRoomMessages(prev, live));
  }, [roomId, phase1EntryLightPass]);

  useLayoutEffect(() => {
    const rid = roomId.trim();
    if (!rid) return;
    noteCmRoomR7RoomOpen(rid);
    if (roomMessages.length > 0) {
      noteCmRoomR7Phase1SeedAvailable(rid, roomMessages.length);
    }
    pushCmR8PerfEvent(rid, "phase1_rows_seed_count", {
      phase1_seed_message_count: roomMessages.length,
      bootstrap_message_count: snapshot?.messages?.length ?? 0,
    });
  }, [roomId, roomMessages.length]);
  const snapshotRef = useRef<CommunityMessengerRoomSnapshot | null>(null);
  const roomMessagesRef = useRef(roomMessages);
  /** F2: 폴백 중 읽음 재조회는 끊김 1번당 1번 */
  const readStateFallbackDoneRef = useRef(false);
  /** F2: 재연결 읽음 재조회 마지막 시각(3초 안 중복 방지) */
  const readStateRefreshAtRef = useRef(0);
  /** 감사 4: 방을 바꾸면 새 방 기준으로 다시 허용 */
  useEffect(() => {
    readStateFallbackDoneRef.current = false;
  }, [roomId]);
  const roomStateCommitCountRef = useRef(0);
  const messagesStateCommitCountRef = useRef(0);
  const participantsStateCommitCountRef = useRef(0);
  const profilesStateCommitCountRef = useRef(0);
  const phase1SnapshotCommitRecordedRef = useRef(false);
  /** `mark_read` — 시트·메시지 액션 등 오버레이 시 금지 */
  const readPhase1OverlayBlockedRef = useRef(false);
  const roomLoadingRef = useRef(false);
  snapshotRef.current = snapshot;
  roomMessagesRef.current = roomMessages;

  /**
   * cached seed — bootstrap·hydration pass 대기 전 타임라인 state 동기(첫 paint FMV)
   * 채팅 P0-1 (Owner 「채팅 P0 승인」 2026-11-11): snapshot 이 바뀐 **같은 렌더**에서 맞춘다(React 「이전 렌더 값으로 state 조정」).
   * 예전 layoutEffect 는 snapshot 커밋 뒤 메시지 커밋을 한 번 더 만들어, 서버 응답 1건마다 방 전체가 2번 그려졌다(실측).
   */
  const [timelineSeedSyncedSnapshot, setTimelineSeedSyncedSnapshot] = useState<typeof snapshot>(null);
  if (timelineSeedSyncedSnapshot !== snapshot) {
    setTimelineSeedSyncedSnapshot(snapshot);
    const snap = snapshot;
    if (snap && !snap.clientShellPlaceholder) {
      const snapMsgs = snap.messages ?? [];
      if (snapMsgs.length > 0 || snap.room.lastMessage?.trim()) {
        setRoomMessages((prev) => {
          if (snapMsgs.length === 0 && prev.length > 0) return prev;
          const next = mergePrimedTimelineSeedIntoExisting({
            roomId: snap.room.id,
            prev,
            seed: snapMsgs,
            historyFloorAt: snap.viewerHistoryFloorAt,
          });
          return next.length > 0 ? next : prev;
        });
      }
    }
  }

  if (!phase1SnapshotCommitRecordedRef.current && snapshot?.room?.id) {
    phase1SnapshotCommitRecordedRef.current = true;
    recordRouteEntryElapsedMetric("messenger_room_entry", "phase1_snapshot_commit_ms");
    if (phase1PerfTrack) endTradePhase1BreakdownSection("store_hydration");
  }

  useEffect(() => {
    if (isCmRoomEntryShellFirstPass()) return;
    const s = snapshot ?? initialServerSnapshot ?? null;
    if (s?.clientShellPlaceholder) return;
    seedMessengerRealtimeFromRoomSnapshot(s);
  }, [initialServerSnapshot, snapshot, phase1EntryLightPass]);

  useEffect(() => {
    if (!snapshot) return;
    roomStateCommitCountRef.current += 1;
    recordRouteEntryMetric("messenger_room_entry", "room_state_commit_count", roomStateCommitCountRef.current);
  }, [snapshot]);

  useEffect(() => {
    if (isCmRoomEntryShellFirstPass()) return;
    const id = String(roomId ?? "").trim();
    setActiveMessengerRealtimeRoom(id || null);
    return () => {
      setActiveMessengerRealtimeRoom(null);
    };
  }, [roomId, phase1EntryLightPass]);

  useEffect(() => {
    const viewerId = snapshotRef.current?.viewerUserId?.trim() || initialServerSnapshot?.viewerUserId?.trim() || "";
    if (!viewerId) return;
    const rid = String(roomId ?? "").trim();
    if (!rid) return;
    const ridNorm = normalizeMessengerRealtimeRoomId(rid);
    return onCommunityMessengerBusEvent((ev) => {
      if ("viewerUserId" in ev && String(ev.viewerUserId) !== viewerId) return;
      const evRoomRaw = "roomId" in ev && typeof (ev as { roomId?: unknown }).roomId === "string" ? (ev as { roomId: string }).roomId : "";
      const evRoomNorm = normalizeMessengerRealtimeRoomId(evRoomRaw);
      if (evRoomNorm !== ridNorm) return;
      if (ev.type === "cm.room.incoming_message") {
        applyIncomingMessageEvent({
          viewerUserId: viewerId,
          roomId: rid,
          messageRow: ev.messageRow,
          /** 버스 incoming_message = INSERT 만 발행 */
          messageEvent: "insert",
          roomSummary: snapshotRef.current?.room ?? initialServerSnapshot?.room ?? undefined,
        });
      } else if (ev.type === "cm.room.read") {
        /** Bus already carries viewer last-read from mark_read — apply into React snapshot
         * so FAB floor does not keep a stale `viewerLastReadMessageId` while unread→0. */
        const busLastRead =
          typeof ev.lastReadMessageId === "string" ? ev.lastReadMessageId.trim() : "";
        patchMessengerRoomReadSnapshotRuntime({
          viewerUserId: viewerId,
          roomId: rid,
          unreadCount: 0,
          ...(busLastRead ? { viewerLastReadMessageId: busLastRead } : {}),
        });
        setSnapshot((prev) => {
          if (!prev) return prev;
          if (prev.room.unreadCount && prev.room.unreadCount > 0) {
            captureMessengerRoomEntryUnread({
              roomId: rid,
              unreadCount: prev.room.unreadCount,
            });
          }
          let viewerLastReadMessageId = prev.viewerLastReadMessageId ?? null;
          if (busLastRead) {
            const msgs = prev.messages ?? [];
            const prevCursor =
              typeof prev.viewerLastReadMessageId === "string"
                ? prev.viewerLastReadMessageId.trim()
                : "";
            if (!prevCursor) {
              viewerLastReadMessageId = busLastRead;
            } else {
              const prevIdx = msgs.findIndex((m) => m.id === prevCursor);
              const nextIdx = msgs.findIndex((m) => m.id === busLastRead);
              if (prevIdx < 0 || nextIdx < 0 || nextIdx > prevIdx) {
                viewerLastReadMessageId = busLastRead;
              }
            }
          }
          return {
            ...prev,
            room: { ...prev.room, unreadCount: 0 },
            viewerLastReadMessageId,
          };
        });
        return;
      } else if (ev.type === "cm.room.summary_patch") {
        patchMessengerRoomSnapshotRuntime({
          viewerUserId: viewerId,
          roomId: rid,
          unreadCount: ev.unreadCount,
          lastReadMessageId: ev.lastReadMessageId,
        });
        setSnapshot((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            room: {
              ...prev.room,
              ...(typeof ev.unreadCount === "number" && Number.isFinite(ev.unreadCount)
                ? { unreadCount: Math.max(0, Math.floor(ev.unreadCount)) }
                : null),
            },
          };
        });
        return;
      } else if (ev.type === "cm.room.local_unread") {
        patchMessengerRoomSnapshotRuntime({
          viewerUserId: viewerId,
          roomId: rid,
          unreadCount: ev.unreadCount,
        });
        setSnapshot((prev) => {
          if (!prev) return prev;
          const nextUnread = Math.max(0, Math.floor(Number(ev.unreadCount) || 0));
          if (nextUnread === 0 && (prev.room.unreadCount ?? 0) > 0) {
            captureMessengerRoomEntryUnread({
              roomId: rid,
              unreadCount: prev.room.unreadCount ?? 0,
            });
          } else if (nextUnread > 0) {
            captureMessengerRoomEntryUnread({
              roomId: rid,
              unreadCount: nextUnread,
            });
          }
          return {
            ...prev,
            room: {
              ...prev.room,
              unreadCount: nextUnread,
            },
          };
        });
        return;
      } else {
        return;
      }
      const mergedMessages = getMessengerRealtimeRoomMessages(rid);
      if (mergedMessages.length > 0) {
        setRoomMessages((prev) => mergeRoomMessages(prev, mergedMessages));
      }
    });
  }, [initialServerSnapshot?.room, initialServerSnapshot?.viewerUserId, roomId, setSnapshot]);
  const [friends, setFriends] = useState<CommunityMessengerProfileLite[]>([]);
  const [friendsLoaded, setFriendsLoaded] = useState(false);
  /** 부트스트랩 대기와 입력창 활성을 분리 — 타임라인만 스켈레톤·보강 */
  const [loading, setLoading] = useState(false);
  /** 초기 부트스트랩(HTTP) 완료 후에만 Realtime 구독 — 마운트 시 중복 요청·구독 레이스 완화 */
  const [roomReadyForRealtime, setRoomReadyForRealtime] = useState(false);
  /** R2-M8: viewport DOM 부착 후에만 virtualizer·파생 목록 마운트 (scroll root 없이 getVirtualItems()=[] 방지) */
  const [timelineViewportMounted, setTimelineViewportMounted] = useState(false);
  const [timelineHeavyLive, setTimelineHeavyLive] = useState(false);
  /** 채팅 P0-1: 무거운 부착 완료 = virtualizer 인스턴스 1회 수신(메시지 변경마다 다시 받지 않음) */
  const [timelineVirtualizer, setTimelineVirtualizer] = useState<MessengerRoomTimelineVirtualizer | null>(null);
  const onTimelineHeavyReady = useCallback((virtualizer: MessengerRoomTimelineVirtualizer) => {
    setTimelineVirtualizer(virtualizer);
    const rid = roomId.trim();
    if (rid) {
      noteCmRoomR6VirtualizerReady(rid);
      scheduleCmRoomTimelineHeavyReadyAfterDom(rid, "timeline_heavy_bundle");
    }
  }, [roomId]);

  const notifyTimelineViewportMounted = useCallback((mounted: boolean) => {
    setTimelineViewportMounted(mounted);
  }, []);

  useLayoutEffect(() => {
    const rid = roomId.trim();
    if (!rid) return;
    /**
     * D5-R1 (Owner 「D5 구현」 2026-11-09): false 로 덮지 않고 「지금 대화 상자가 실제로 붙어 있는지」로 맞춘다.
     * 하위 대화 상자의 ref(`attachMessagesViewportRef` → true)가 이 상위 layout effect 보다 먼저 실행되어,
     * false 로 덮으면 다시 true 가 될 계기가 없었다 — 1:1 방·재진입 그룹방에서 진입 위치 결정(entry anchor)이
     * 한 번도 실행되지 않음(운영 실측: ref 는 화면 요소를 가리키는데 표시 false · 스크롤 엔진 idle).
     */
    setTimelineViewportMounted(Boolean(messagesViewportRef.current));
    setTimelineHeavyLive(false);
    setTimelineVirtualizer(null);
  }, [roomId]);

  /** scroll root 부착 직후 heavy virtualizer — rAF 지연 없이 동일 layout commit (fallback→virtual 2paint 방지). */
  useLayoutEffect(() => {
    if (!timelineViewportMounted) return;
    setTimelineHeavyLive(true);
    const rid = roomId.trim();
    if (rid) noteCmRoomR6HeavyHostMount(rid);
  }, [roomId, timelineViewportMounted]);

  useEffect(() => {
    const viewerId = snapshot?.viewerUserId?.trim() || initialServerSnapshot?.viewerUserId?.trim() || "";
    const readAckRoomId = String(streamRoomId ?? "").trim();
    if (!viewerId || !roomReadyForRealtime || !readAckRoomId) return;
    /** 방 단위 비공개 토픽 `cm-read-ack:<canonical roomId>` — 서버 발행 id 와 동일(`streamRoomId`) */
    return acquireCommunityMessengerReadAckBroadcast(viewerId, readAckRoomId);
  }, [snapshot?.viewerUserId, initialServerSnapshot?.viewerUserId, roomReadyForRealtime, streamRoomId]);
  const [busy, setBusy] = useState<string | null>(null);
  const [messageActionItem, setMessageActionItem] = useState<CommunityMessengerMessageActionOpenState | null>(null);
  const [replyToMessage, setReplyToMessage] = useState<(CommunityMessengerMessage & { pending?: boolean }) | null>(
    null
  );
  const [editingMessage, setEditingMessage] = useState<(CommunityMessengerMessage & { pending?: boolean }) | null>(
    null
  );
  /** 방 이동 시 답장·수정 대상은 이전 방과 섞이지 않도록 초기화 */
  useEffect(() => {
    setReplyToMessage(null);
    setEditingMessage(null);
  }, [roomId]);

  const replyDraftTargetId = replyToMessage?.id ?? null;
  const editingDraftTargetId = editingMessage?.id ?? null;
  /** 대상 메시지가 목록에서 사라지면(삭제·나만 숨김·동기화) 답장 바를 비워 고아 상태 방지 */
  useEffect(() => {
    if (!replyDraftTargetId) return;
    if (loading) return;
    if (!roomMessages.some((m) => m.id === replyDraftTargetId)) {
      setReplyToMessage(null);
    }
  }, [roomMessages, replyDraftTargetId, loading]);
  useEffect(() => {
    if (!editingDraftTargetId) return;
    if (loading) return;
    if (!roomMessages.some((m) => m.id === editingDraftTargetId)) {
      setEditingMessage(null);
    }
  }, [roomMessages, editingDraftTargetId, loading]);

  const [callStubSheet, setCallStubSheet] = useState<CommunityMessengerMessageActionOpenState | null>(null);
  const [hiddenCallStubIds, setHiddenCallStubIds] = useState<Set<string>>(() => new Set());
  const composerTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [roomPreferences, setRoomPreferences] = useState(() => readCommunityMessengerLocalSettings());
  const [message, setMessage] = useState("");
  /**
   * FAIL-1 감사 #2: 전송 실패 입력창 복원 1회성 신호. 입력창은 `message` 값 변화가 아니라 이 수가 바뀔 때 draft 를 맞춘다
   * (비움 "" 과 복원 글이 한 렌더로 묶여 `message` 가 그대로여도 복원이 빠지지 않게).
   */
  const [composerRestoreNonce, setComposerRestoreNonce] = useState(0);
  const restoreComposerMessage = useCallback((text: string) => {
    setMessage(text);
    setComposerRestoreNonce((n) => n + 1);
  }, []);
  const [inviteIds, setInviteIds] = useState<string[]>([]);
  const [privateGroupNoticeDraft, setPrivateGroupNoticeDraft] = useState("");
  const [groupAllowMemberInvite, setGroupAllowMemberInvite] = useState(true);
  const [groupAllowAdminInvite, setGroupAllowAdminInvite] = useState(true);
  const [groupAllowAdminKick, setGroupAllowAdminKick] = useState(true);
  const [groupAllowAdminEditNotice, setGroupAllowAdminEditNotice] = useState(true);
  const [groupAllowMemberUpload, setGroupAllowMemberUpload] = useState(true);
  const [groupAllowMemberCall, setGroupAllowMemberCall] = useState(true);
  const [memberActionTarget, setMemberActionTarget] = useState<CommunityMessengerProfileLite | null>(null);
  const [inviteSearchQuery, setInviteSearchQuery] = useState("");
  const [openGroupTitle, setOpenGroupTitle] = useState("");
  const [privateGroupTitle, setPrivateGroupTitle] = useState("");
  const [openGroupSummary, setOpenGroupSummary] = useState("");
  const [openGroupPassword, setOpenGroupPassword] = useState("");
  const [openGroupMemberLimit, setOpenGroupMemberLimit] = useState("200");
  const [openGroupDiscoverable, setOpenGroupDiscoverable] = useState(true);
  const [openGroupJoinPolicy, setOpenGroupJoinPolicy] = useState<"password" | "free">("password");
  const [openGroupIdentityPolicy, setOpenGroupIdentityPolicy] = useState<"real_name" | "alias_allowed">("alias_allowed");
  const [activeSheet, setActiveSheet] = useState<
    | null
    | "attach"
    | "attach-confirm"
    | "menu"
    | "members"
    | "invite"
    | "info"
    | "search"
    | "media"
    | "files"
    | "links"
    | "stickers"
    | "emoji"
  >(null);
  const [roomSearchQuery, setRoomSearchQuery] = useState("");
  const [managedDirectCallError, setManagedDirectCallError] = useState<string | null>(null);
  /** 그룹 URL 자동 수락 effect 예외 시(훅이 잡지 못한 throw) 안내 */
  const [groupCallAutoAcceptNotice, setGroupCallAutoAcceptNotice] = useState<string | null>(null);
  const [infoSheetFocus, setInfoSheetFocus] = useState<null | "notice" | "permissions" | "history">(null);
  const [pagedRoomMembers, setPagedRoomMembers] = useState<CommunityMessengerProfileLite[]>([]);
  const [membersListNextOffset, setMembersListNextOffset] = useState<number | null>(null);
  const [membersPagingBusy, setMembersPagingBusy] = useState(false);
  const membersPageInitializedRef = useRef(false);
  const prevActiveSheetRef = useRef<typeof activeSheet>(null);
  const roomMembersDisplayRef = useRef<CommunityMessengerProfileLite[]>([]);

  useMessengerRoomPhase1SilentBootstrapThrottleCleanup({
    roomId,
    silentBootstrapThrottleCoalesceTimerRef,
  });

  useLayoutEffect(() => {
    consumeCommunityMessengerRoomNavTap(roomId);
    beginCmRoomEntryPriorityMode(roomId);
    resetCmRoomEntryTraceSession(roomId);
    resetCmRoomR5TimelineMountInstrumentation(roomId);
    resetCmRoomR6DisplayReadyInstrumentation(roomId);
    resetCmRoomR7FirstRowCommitInstrumentation(roomId);
    cancelMessengerRoomEntryHydration("room_change");
    ensureCmRoomEntryRouteT0();
    attachMessengerRoomEntryHydrationSchedulerSurface(true);
    return () => {
      attachMessengerRoomEntryHydrationSchedulerSurface(false);
      endCmRoomEntryPriorityMode("room_unmount");
    };
  }, [roomId]);

  /** TRUE PASS-0 shell timing was Pass0Shell-only — file deleted in Phase J slice-2. */

  useMessengerRoomPhase1ViewerBootstrapDedupSync({
    snapshotViewerUserId: snapshot?.viewerUserId,
    viewerBootstrapDedupRef,
  });

  useMessengerRoomReaderScrollRoomLifecycle({ roomId, streamRoomId });

  useEffect(() => {
    const syncPreferences = () => {
      setRoomPreferences(readCommunityMessengerLocalSettings());
    };
    // `roomPreferences` is initialized from the same read in `useState` above; skip
    // duplicate work on mount—`COMMUNITY_MESSENGER_PREFERENCE_EVENT` still resyncs when prefs change.
    if (typeof window === "undefined") return;
    window.addEventListener(COMMUNITY_MESSENGER_PREFERENCE_EVENT, syncPreferences as EventListener);
    return () => {
      window.removeEventListener(COMMUNITY_MESSENGER_PREFERENCE_EVENT, syncPreferences as EventListener);
    };
  }, []);

  const bootstrapAccessDeniedRedirectRef = useRef(false);
  const reportTimelineBootstrapOutcomeRef =
    useRef<(payload: TimelineBootstrapOutcomePayload) => void>(() => {});
  const onBlockingBootstrapDeniedRef = useRef<(status: number) => void>(() => {});
  onBlockingBootstrapDeniedRef.current = (_status: number) => {
    if (bootstrapAccessDeniedRedirectRef.current) return;
    bootstrapAccessDeniedRedirectRef.current = true;
    redirectResourceAccessDenied(router, "/community-messenger", {
      dedupeKey: `cm-room:${roomId}`,
    });
  };

  useEffect(() => {
    bootstrapAccessDeniedRedirectRef.current = false;
  }, [roomId]);

  const refreshBootstrapDepsRef = useRef({
    roomId,
    viewerBootstrapDedupRef,
    setSnapshot,
    setRoomMessages,
    setLoading,
    setRoomReadyForRealtime,
    loadedRef,
    deferredMemberBootstrapRef,
    silentRoomRefreshBusyRef,
    silentRoomRefreshAgainRef,
    silentBootstrapThrottleCoalesceTimerRef,
    swrDeferredBootstrapTimerRef,
    onBlockingBootstrapDenied: (status: number) => onBlockingBootstrapDeniedRef.current(status),
    reportTimelineBootstrapOutcome: (payload: TimelineBootstrapOutcomePayload) =>
      reportTimelineBootstrapOutcomeRef.current(payload),
  });
  refreshBootstrapDepsRef.current = {
    roomId,
    viewerBootstrapDedupRef,
    setSnapshot,
    setRoomMessages,
    setLoading,
    setRoomReadyForRealtime,
    loadedRef,
    deferredMemberBootstrapRef,
    silentRoomRefreshBusyRef,
    silentRoomRefreshAgainRef,
    silentBootstrapThrottleCoalesceTimerRef,
    swrDeferredBootstrapTimerRef,
    onBlockingBootstrapDenied: (status: number) => onBlockingBootstrapDeniedRef.current(status),
    reportTimelineBootstrapOutcome: (payload: TimelineBootstrapOutcomePayload) =>
      reportTimelineBootstrapOutcomeRef.current(payload),
  };

  const refreshBootstrapImplRef = useRef<ReturnType<typeof createMessengerRoomBootstrapRefresh> | null>(
    null
  );

  const ensureRefreshBootstrapImpl = useCallback(() => {
    if (refreshBootstrapImplRef.current) return refreshBootstrapImplRef.current;
    const d = refreshBootstrapDepsRef.current;
    refreshBootstrapImplRef.current = createMessengerRoomBootstrapRefresh({
      roomId: d.roomId,
      viewerBootstrapDedupRef: d.viewerBootstrapDedupRef,
      setSnapshot: d.setSnapshot,
      setRoomMessages: d.setRoomMessages,
      setLoading: d.setLoading,
      setRoomReadyForRealtime: d.setRoomReadyForRealtime,
      loadedRef: d.loadedRef,
      deferredMemberBootstrapRef: d.deferredMemberBootstrapRef,
      silentRoomRefreshBusyRef: d.silentRoomRefreshBusyRef,
      silentRoomRefreshAgainRef: d.silentRoomRefreshAgainRef,
      silentBootstrapThrottleCoalesceTimerRef: d.silentBootstrapThrottleCoalesceTimerRef,
      swrDeferredBootstrapTimerRef: d.swrDeferredBootstrapTimerRef,
      onBlockingBootstrapDenied: d.onBlockingBootstrapDenied,
      reportTimelineBootstrapOutcome: d.reportTimelineBootstrapOutcome,
    });
    return refreshBootstrapImplRef.current;
  }, []);

  /** trade shell-critical 첫 render — factory 생성을 첫 refresh 호출(대개 useEffect)까지 미룸 */
  const refreshBootstrap = useMemo((): ReturnType<typeof createMessengerRoomBootstrapRefresh> => {
    if (phase1EntryLightPass) {
      return (silent, opts) => ensureRefreshBootstrapImpl()(silent, opts);
    }
    return ensureRefreshBootstrapImpl();
  }, [ensureRefreshBootstrapImpl, phase1EntryLightPass, roomId]);

  const entrySilentBurstUntilRef = useRef(0);
  const entrySilentRefreshDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const entrySilentBurstAwaitRef = useRef<{ promise: Promise<void>; resolve: () => void } | null>(null);
  /** 시드 진입 — 실제 composer 가 준비될 때까지 silent `refresh(true)` 보류 (`seeded-silent-refresh-hold`) */
  const seededSilentHoldRef = useRef<SeededSilentRefreshHold | null>(null);
  const seededSilentHoldArmRef = useRef<{ roomId: string; generation: number } | null>(null);
  if (seededSilentHoldRef.current == null) seededSilentHoldRef.current = createSeededSilentRefreshHold();
  /* 렌더 중 arm — 자식 composer 의 layout effect 가 부모보다 먼저 돌아도 현재 세대를 읽는다 */
  if (seededSilentHoldArmRef.current?.roomId !== roomId) {
    seededSilentHoldArmRef.current = {
      roomId,
      generation: seededSilentHoldRef.current.arm(Boolean(initialServerSnapshot)),
    };
  }

  useLayoutEffect(() => {
    entrySilentBurstUntilRef.current =
      (typeof performance !== "undefined" ? performance.now() : Date.now()) + ROOM_ENTRY_SILENT_REFRESH_BURST_MS;
    const seededHold = seededSilentHoldRef.current!;
    const seededHoldGeneration = seededSilentHoldArmRef.current?.generation ?? 0;
    return () => {
      clearCmRoomForegroundBootstrapLock(roomId);
      clearCmBootstrapDebounceForRoom(roomId);
      seededHold.disarm(seededHoldGeneration);
      if (swrDeferredBootstrapTimerRef.current != null) {
        clearTimeout(swrDeferredBootstrapTimerRef.current);
        swrDeferredBootstrapTimerRef.current = null;
      }
      if (entrySilentRefreshDebounceTimerRef.current != null) {
        clearTimeout(entrySilentRefreshDebounceTimerRef.current);
        entrySilentRefreshDebounceTimerRef.current = null;
      }
      const pending = entrySilentBurstAwaitRef.current;
      if (pending) {
        entrySilentBurstAwaitRef.current = null;
        pending.resolve();
      }
    };
  }, [roomId]); // eslint-disable-line react-hooks/exhaustive-deps -- roomId 전환 시에만 시드·게이트 재설정

  const notifyComposerTextareaVisibleForSeededBootstrap = useCallback(
    (signal?: SeededSilentHoldSignal): boolean =>
      seededSilentHoldRef.current?.release(signal, snapshotRef.current) ?? false,
    []
  );
  const readSeededSilentHoldGeneration = useCallback(() => seededSilentHoldRef.current?.activeGeneration() ?? 0, []);

  const refresh = useCallback<MessengerRoomBootstrapRefreshFn>(
    async (silent, opts) => {
      if (silent === true && isDevSafeMode() && !opts?.forceSilentNetwork) {
        return;
      }
      if (silent === true && !opts?.forceSilentNetwork) {
        const seededHoldPending = seededSilentHoldRef.current?.pending();
        if (seededHoldPending) await seededHoldPending;
        const now = typeof performance !== "undefined" ? performance.now() : Date.now();
        if (now < entrySilentBurstUntilRef.current) {
          let slot = entrySilentBurstAwaitRef.current;
          if (!slot) {
            let resolve!: () => void;
            const promise = new Promise<void>((r) => {
              resolve = r;
            });
            slot = { promise, resolve };
            entrySilentBurstAwaitRef.current = slot;
          }
          if (entrySilentRefreshDebounceTimerRef.current != null) {
            clearTimeout(entrySilentRefreshDebounceTimerRef.current);
          }
          const awaitSlot = slot;
          entrySilentRefreshDebounceTimerRef.current = setTimeout(() => {
            entrySilentRefreshDebounceTimerRef.current = null;
            void refreshBootstrap(true).finally(() => {
              entrySilentBurstAwaitRef.current = null;
              awaitSlot.resolve();
            });
          }, ROOM_ENTRY_SILENT_REFRESH_DEBOUNCE_MS);
          return awaitSlot.promise;
        }
      }
      await refreshBootstrap(silent, opts);
    },
    [refreshBootstrap]
  );

  const {
    timelineLoadFailed,
    reportTimelineBootstrapOutcome,
    retryTimelineLoad,
  } = useMessengerRoomTimelineBootstrapFailure({
    roomId: String(roomId ?? "").trim(),
    roomMessagesRef,
    snapshotRef,
    refresh,
    setLoading,
  });

  reportTimelineBootstrapOutcomeRef.current = reportTimelineBootstrapOutcome;

  useNotificationSurfaceCommunityMessengerRoom(roomId, Boolean(snapshot ?? initialServerSnapshot));

  useMessengerRoomLocalIndexedDbSnapshot({
    roomId,
    viewerUserId:
      snapshot?.viewerUserId?.trim() ||
      initialServerSnapshot?.viewerUserId?.trim() ||
      initialViewerId?.trim() ||
      null,
    snapshotRef,
    snapshot,
    setSnapshot,
    setLoading,
    loadedRef,
    setRoomReadyForRealtime,
  });

  useMessengerRoomBootstrapLifecycle({
    roomId,
    initialServerSnapshot,
    refresh,
    loadedRef,
    setRoomReadyForRealtime,
  });

  /** 셸 placeholder 고착 시 blocking bootstrap 재시도 — gate skip·네트워크 실패 등 2차 방어 */
  useEffect(() => {
    if (!snapshot?.clientShellPlaceholder) return;
    const rid = roomId.trim();
    if (!rid || typeof window === "undefined") return;
    const recoverTimer = window.setTimeout(() => {
      if (!snapshotRef.current?.clientShellPlaceholder) return;
      void refresh(false, {
        triggerReason: "placeholder_stuck_recover",
        forceForegroundBlock: true,
        forceSilentNetwork: true,
      });
    }, 2400);
    return () => {
      window.clearTimeout(recoverTimer);
    };
  }, [roomId, refresh, snapshot?.clientShellPlaceholder]);

  useEffect(() => {
    const snap = snapshot;
    const id = roomId.trim();
    if (!snap?.viewerUserId || !id) return;
    if (snap.clientShellPlaceholder) return;
    primeHotRoomSnapshot(id, snap);
  }, [roomId, snapshot]);

  /** 거래 1:1 — Phase2·Trade 카드 청크보다 먼저 상품/거래 상세 GET 을 시작해 "불러오는 중" 체감을 줄인다. */
  useEffect(() => {
    const m = snapshot?.room.contextMeta;
    if (!m || m.kind !== "trade") return;
    const pcid = typeof m.productChatId === "string" ? m.productChatId.trim() : "";
    if (!pcid) return;
    void fetchChatRoomDetailApi(pcid);
  }, [snapshot?.room.contextMeta]);

  useLayoutEffect(() => {
    /** S-2 H: 다시 연 방 — 「방금 나간 방」 표시 해제(이후 서버 응답 기준 캐시는 정상 저장) */
    clearRoomLeftLocally(String(roomId ?? ""));
    return () => {
      const snap = snapshotRef.current;
      const id = String(roomId ?? "").trim();
      /** 나가기 직후 닫히는 방은 옛 타임라인으로 캐시를 다시 채우지 않는다(primeHotRoomSnapshot 안에서 거름) */
      if (snap?.viewerUserId && id && !snap.clientShellPlaceholder) primeHotRoomSnapshot(id, snap);
    };
  }, [roomId]);

  useMessengerRoomPhase1MonitorFlushOnRoomUnmount({ roomId });

  useEffect(() => {
    setPagedRoomMembers([]);
    setMembersListNextOffset(null);
    membersPageInitializedRef.current = false;
  }, [roomId]);

  useEffect(() => {
    if (!snapshot) return;
    if (membersPageInitializedRef.current) return;
    membersPageInitializedRef.current = true;
    if (snapshot.membersDeferred) {
      setMembersListNextOffset(0);
    } else {
      setMembersListNextOffset(snapshot.membersTruncated ? COMMUNITY_MESSENGER_ROOM_BOOTSTRAP_MEMBER_CAP : null);
    }
  }, [snapshot]);

  const openInfoSheetFromUrl = useCallback(() => {
    setActiveSheet("info");
  }, []);

  useMessengerRoomUrlSyncEffects({
    roomId,
    resourceRoomId: streamRoomId,
    pathname,
    routerReplace: router.replace,
    searchParams,
    snapshot,
    loading,
    refresh,
    contextMetaFromUrlHandledRef,
    sheetInfoFromUrlHandledRef,
    openInfoSheetFromUrl,
  });

  const { catchUpNewerMessages, reconcileLatestMessages, entryCatchUp, catchUpAfterRemoteBump } = useMessengerRoomRemoteCatchup({
    roomId,
    streamRoomId,
    refresh,
    snapshotRef,
    roomMessagesRef,
    setRoomMessages,
  });

  useEffect(() => {
    if (!roomReadyForRealtime) return;
    const rid = (streamRoomId || roomId).trim();
    if (!rid) return;
    /**
     * 1단계 결함 D-13 (2026-10-26): `after=` 는 새 행만 받아 방 밖에서 일어난 같은 id 의 전체삭제를 놓친다.
     * 진입 때 최신 창을 1회 다시 받아 캐시·스냅샷으로 그린 원문을 서버 상태로 맞춘다.
     * 채팅 P0-2 (Owner 「채팅 P0 승인」 2026-11-11): 최신 창 1건 — 창이 내 마지막 메시지를 덮지 못할 때만 `after=` 추가.
     */
    void entryCatchUp();
  }, [entryCatchUp, roomId, roomReadyForRealtime, streamRoomId]);

  useMessengerRoomVisibilityBusCatchup({
    roomId,
    streamRoomId,
    catchUpNewerMessages,
    reconcileLatestMessages,
    refresh,
    /** 첫 읽기 실패 화면이 떠 있는 동안 — 앱 복귀 다시 읽기는 실패 화면이 1번 (재감사 낮음 13) */
    timelineFailureShown: timelineLoadFailed && roomMessages.length === 0,
  });

  /**
   * 상대 `community_messenger_participants` UPDATE 가 오면 읽음 커서를 스냅샷에 즉시 반영한다.
   * `refresh(true)` 만 기다리면 silent 부트스트랩 400ms coalesce 등으로 라벨이 늦거나 유실될 수 있다.
   */
  /** L3: 커서 메시지가 로컬에 없을 때만 쓰는 silent 정합 디바운스 타이머 */
  const readCursorMissingRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (readCursorMissingRefreshTimerRef.current != null) {
        clearTimeout(readCursorMissingRefreshTimerRef.current);
        readCursorMissingRefreshTimerRef.current = null;
      }
    },
    []
  );
  const onParticipantPostgresForPeerRead = useCallback(
    (
      payload: {
        eventType: string;
        roomId: string;
        newRecord: Record<string, unknown> | null;
        oldRecord: Record<string, unknown> | null;
      },
      applySource: "participant_pg" | "read_ack_broadcast" | "entry_silent" = "participant_pg"
    ) => {
      const evRoom = payload.roomId.trim();
      const ledgerRoomId = streamRoomId.trim();
      const routeRoomId =
        typeof window !== "undefined"
          ? window.location.pathname.match(/\/community-messenger\/rooms\/([^/?#]+)/)?.[1]?.trim().toLowerCase() ?? null
          : null;
      const activeRoomId = useMessengerRealtimeStore.getState().activeRoomId;
      if (!evRoom || !ledgerRoomId || evRoom.toLowerCase() !== ledgerRoomId.toLowerCase()) {
        cmRtReadSyncLog("event_ignored_reason", {
          roomId: ledgerRoomId,
          ignoredReason: "participant_room_id_mismatch",
          payloadRoomId: evRoom || null,
          streamRoomId: ledgerRoomId,
          routeRoomId,
          activeRoomId,
        });
        return;
      }
      if (payload.eventType === "DELETE") return;
      const row = payload.newRecord;
      if (!row) return;
      const peerUid = String(row.user_id ?? "").trim();
      const snap = snapshotRef.current;
      if (!snap || snap.room.roomType !== "direct" || !snap.readReceipt) {
        cmRtReadSyncLog("event_ignored_reason", {
          roomId: ledgerRoomId,
          viewerUserId: snap?.viewerUserId ?? null,
          ignoredReason: !snap ? "no_snapshot" : snap.room.roomType !== "direct" ? "not_direct_room" : "no_read_receipt",
          routeRoomId,
          activeRoomId,
        });
        return;
      }
      if (!peerUid || messengerUserIdsEqual(peerUid, snap.viewerUserId)) {
        cmRtReadSyncLog("event_ignored_reason", {
          roomId: ledgerRoomId,
          viewerUserId: snap.viewerUserId,
          participantUserId: peerUid || null,
          ignoredReason: "own_participant_row",
          isSelf: true,
          routeRoomId,
          activeRoomId,
        });
        return;
      }
      const lrmRaw = row.last_read_message_id;
      const lrmStr = typeof lrmRaw === "string" && lrmRaw.trim() ? lrmRaw.trim() : null;
      const lraRaw = row.last_read_at;
      const lraStr = typeof lraRaw === "string" && lraRaw.trim() ? lraRaw.trim() : null;
      if (!lrmStr && !lraStr) {
        cmRtReadSyncLog("event_ignored_reason", {
          roomId: ledgerRoomId,
          viewerUserId: snap.viewerUserId,
          participantUserId: peerUid,
          ignoredReason: "no_last_read_fields",
          routeRoomId,
          activeRoomId,
        });
        return;
      }

      cmRtReadSyncLog("participant_update_is_peer_read", {
        roomId: ledgerRoomId,
        viewerUserId: snap.viewerUserId,
        participantUserId: peerUid,
        lastReadMessageId: lrmStr,
        lastReadAt: lraStr,
        isPeer: true,
        routeRoomId,
        activeRoomId,
        channelScope: applySource,
      });

      const messageCreatedAtById = new Map<string, string>();
      for (const m of roomMessagesRef.current) {
        const id = String(m.id ?? "").trim();
        if (!id || m.pending) continue;
        const ca = typeof m.createdAt === "string" && m.createdAt.trim() ? m.createdAt.trim() : "";
        if (ca) messageCreatedAtById.set(id, ca);
      }
      for (const m of snap.messages) {
        const id = String(m.id ?? "").trim();
        if (!id || messageCreatedAtById.has(id)) continue;
        const ca = typeof m.createdAt === "string" && m.createdAt.trim() ? m.createdAt.trim() : "";
        if (ca) messageCreatedAtById.set(id, ca);
      }

      if (
        !shouldAdvancePeerReadReceiptCursor({
          prev: snap.readReceipt,
          nextMessageId: lrmStr,
          nextReadAt: lraStr,
          messageCreatedAtById,
        })
      ) {
        cmRtReadSyncLog("peer_read_pointer_before_after", {
          roomId: ledgerRoomId,
          viewerUserId: snap.viewerUserId,
          participantUserId: peerUid,
          before: {
            lastReadMessageId: snap.readReceipt?.lastReadMessageId ?? null,
            lastReadAt: snap.readReceipt?.lastReadAt ?? null,
          },
          after: { lastReadMessageId: lrmStr, lastReadAt: lraStr },
          ignoredReason: "shouldAdvancePeerReadReceiptCursor_false",
        });
        cmReadUiLog("peer_read_pointer_blocked", {
          roomId: ledgerRoomId,
          source: "realtime",
          peerUserId: peerUid,
          nextLastReadMessageId: lrmStr,
          nextLastReadAt: lraStr,
          prevLastReadMessageId: snap.readReceipt?.lastReadMessageId ?? null,
          reason: "shouldAdvancePeerReadReceiptCursor_false",
        });
        cmRtReadSyncLog("event_ignored_reason", {
          roomId: ledgerRoomId,
          viewerUserId: snap.viewerUserId,
          ignoredReason: "peer_read_cursor_not_advanced",
          routeRoomId,
          activeRoomId,
        });
        return;
      }

      let createdAtForCursor: string | undefined;
      if (lrmStr) {
        const fromLive = roomMessagesRef.current.find((m) => m.id === lrmStr)?.createdAt;
        const fromSnap = snap.messages.find((m) => m.id === lrmStr)?.createdAt;
        const t = fromLive ?? fromSnap;
        if (typeof t === "string" && t.trim()) createdAtForCursor = t.trim();
      }

      setSnapshot((prev) => {
        if (!prev || String(prev.room.id) !== String(snap.room.id) || !prev.readReceipt) return prev;
        /** P1 S3-(e): 새 커서 id 의 created_at 을 못 찾으면 옛 시각을 섞지 않고 비운다 */
        return {
          ...prev,
          readReceipt: applyPeerReadReceiptRealtimePatch(prev.readReceipt, {
            lastReadMessageId: lrmStr || null,
            lastReadAt: lraStr || null,
            createdAtForCursor: createdAtForCursor ?? null,
          }),
        };
      });
      /** D-12: 같은 값을 방 캐시에도 — 나갔다 다시 들어올 때 옛 「안 읽음」으로 먼저 그리지 않게 */
      if (snap.viewerUserId) {
        patchRoomPeerReadReceiptInSnapshotCache({
          roomId: String(snap.room.id),
          viewerUserId: snap.viewerUserId,
          lastReadMessageId: lrmStr || null,
          lastReadAt: lraStr || null,
          lastReadMessageCreatedAt: createdAtForCursor ?? null,
        });
      }
      cmRtReadSyncLog("read_receipt_patch_apply", {
        roomId: ledgerRoomId,
        viewerUserId: snap.viewerUserId,
        participantUserId: peerUid,
        lastReadMessageId: lrmStr,
        lastReadAt: lraStr,
        routeRoomId,
        activeRoomId,
        channelScope: applySource,
      });
      cmRtReadSyncLog("peer_read_pointer_update", {
        roomId: ledgerRoomId,
        viewerUserId: snap.viewerUserId,
        participantUserId: peerUid,
        lastReadMessageId: lrmStr,
        lastReadAt: lraStr,
        channelScope: applySource,
      });
      cmRtReadSyncLog("bubble_unread_recomputed", {
        roomId: ledgerRoomId,
        viewerUserId: snap.viewerUserId,
        lastReadMessageId: lrmStr,
        channelScope: applySource,
      });
      if (applySource === "read_ack_broadcast") {
        cmRtReadSyncLog("bubble_unread_removed", {
          roomId: ledgerRoomId,
          viewerUserId: snap.viewerUserId,
          lastReadMessageId: lrmStr,
          channelScope: applySource,
        });
      }
      cmReadUiLog("peer_read_pointer_update", {
        roomId: ledgerRoomId,
        source: applySource === "read_ack_broadcast" ? "read_ack_broadcast" : "realtime",
        peerUserId: peerUid,
        lastReadMessageId: lrmStr,
        lastReadAt: lraStr,
        reason: applySource === "read_ack_broadcast" ? "read_ack_broadcast" : "participant_postgres_update",
      });
      cmReadUiLog("room_bubble_read_state_patch", {
        roomId: ledgerRoomId,
        source: "realtime",
        reason: "readReceipt_snapshot_merge",
      });
      const uid = snap.viewerUserId.trim();
      if (uid) {
        patchMessengerRoomSnapshotRuntime({
          viewerUserId: uid,
          roomId: ledgerRoomId,
          lastReadMessageId: lrmStr,
        });
        postCommunityMessengerBusEvent({
          type: "cm.room.summary_patch",
          roomId: ledgerRoomId,
          viewerUserId: uid,
          lastReadMessageId: lrmStr ?? null,
          at: Date.now(),
        });
        /**
         * L3 (P2): 읽음 신호마다 하던 강제 silent bootstrap 을 없앤다 — 위 스냅샷 패치가 즉시 반영한다.
         * 커서 메시지가 로컬에 없을 때만(창 밖·숨김 등) 1초 디바운스로 silent 정합 1회.
         * `entry_silent` 는 방금 받은 silent_delta(D-12 ③) 결과라 다시 받지 않는다(채팅 P0-2).
         */
        if (applySource !== "entry_silent" && lrmStr && !messageCreatedAtById.has(lrmStr)) {
          if (readCursorMissingRefreshTimerRef.current != null) {
            clearTimeout(readCursorMissingRefreshTimerRef.current);
          }
          readCursorMissingRefreshTimerRef.current = setTimeout(() => {
            readCursorMissingRefreshTimerRef.current = null;
            forgetMessengerRoomClientBootstrapFlights({ roomId: ledgerRoomId, viewerUserId: uid });
            void refresh(true, { forceSilentNetwork: true, triggerReason: "read_cursor_missing_silent" });
          }, 1_000);
        }
      }
    },
    [streamRoomId, refresh]
  );

  /**
   * 1단계 결함 D-12 ③ (2026-10-26): 방 캐시 재사용으로 부트스트랩 없이 들어온 경우, 방 밖에 있던 동안의
   * 상대 읽음은 실시간으로 받지 못했다(실측 03:45:11 재진입 요청에 읽음 위치 없음). 1:1 방에서만 가벼운
   * silent_delta 를 1회 받아(CDN 캐시 우회 no-store) 상대 읽음 위치를 앞으로만 반영한다.
   */
  useEffect(() => {
    if (!roomReadyForRealtime) return;
    const ledger = streamRoomId.trim();
    if (!ledger) return;
    const reused =
      consumeForegroundBootstrapReuseSkip(roomId) ||
      (ledger !== roomId.trim() && consumeForegroundBootstrapReuseSkip(ledger));
    if (!reused) return;
    if (snapshotRef.current?.room.roomType !== "direct") return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(
          `${communityMessengerRoomBootstrapPath(ledger)}?snapshotTier=silent_delta&cmReqSrc=room_silent`,
          { cache: "no-store", credentials: "include" }
        );
        if (!res.ok || cancelled) return;
        const delta = parseCommunityMessengerRoomSnapshotResponse(await res.json());
        const rr = delta?.readReceipt;
        if (cancelled || !rr?.readerUserId) return;
        onParticipantPostgresForPeerRead(
          {
            eventType: "UPDATE",
            roomId: ledger,
            newRecord: {
              user_id: rr.readerUserId,
              last_read_message_id: rr.lastReadMessageId,
              last_read_at: rr.lastReadAt,
            },
            oldRecord: null,
          },
          "entry_silent"
        );
      } catch {
        /* best-effort — 실패해도 지금과 같은 동작 */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [onParticipantPostgresForPeerRead, roomId, roomReadyForRealtime, streamRoomId]);

  useEffect(() => {
    const viewerId = snapshotRef.current?.viewerUserId?.trim() || initialServerSnapshot?.viewerUserId?.trim() || "";
    if (!viewerId) return;
    const rid = String(roomId ?? "").trim();
    const ridNorm = normalizeMessengerRealtimeRoomId(rid);
    const ledgerNorm = normalizeMessengerRealtimeRoomId(String(streamRoomId ?? "").trim());
    return onCommunityMessengerBusEvent((ev) => {
      if (ev.type !== "cm.room.peer_read_ack") return;
      const evRoomNorm = normalizeMessengerRealtimeRoomId(ev.roomId);
      if (evRoomNorm !== ledgerNorm && evRoomNorm !== ridNorm) return;
      if (messengerUserIdsEqual(ev.readerUserId, viewerId)) return;
      onParticipantPostgresForPeerRead(
        {
          eventType: "UPDATE",
          roomId: ev.roomId,
          newRecord: {
            user_id: ev.readerUserId,
            room_id: ev.roomId,
            last_read_message_id: ev.lastReadMessageId,
            last_read_at: ev.lastReadAt,
          },
          oldRecord: null,
        },
        "read_ack_broadcast"
      );
    });
  }, [initialServerSnapshot?.viewerUserId, onParticipantPostgresForPeerRead, roomId, streamRoomId]);

  const timelineInitialLoadComplete = useMessengerRoomTimelineInitialLoadComplete({
    roomId: String(roomId ?? "").trim(),
    loadedRef,
    loading,
    roomMessages,
    snapshot,
  });

  useMessengerRoomRealtimeMessageIngest({
    routeRoomId: String(roomId ?? "").trim(),
    streamRoomId,
    snapshot,
    initialServerSnapshot,
    viewerUserIdHint: initialViewerId || undefined,
    roomReadyForRealtime,
    snapshotRef,
    roomMembersDisplayRef,
    stickToBottomRef,
    messagesViewportRef,
    peerTailMarkReadHintRef,
    setRoomMessages,
    timelineInitialLoadComplete,
    onParticipantPostgres: onParticipantPostgresForPeerRead,
    onRefresh: (reason) => {
      // Realtime 메시지 이벤트가 RLS/Publication/세션 레이스로 누락돼도
      // 방 화면은 unread/participants 변화(onRefresh)만으로 즉시 증분 동기화해 따라잡는다.
      void (async () => {
        const mergedNewMessages = await catchUpNewerMessages();
        /**
         * D2 R2·R3(2026-11-26): 재연결 묶음·실시간 끊김 폴백은 새 메시지(`after=`)만 — 새 것이 없어도 bootstrap 을 다시 받지 않는다
         * (안티패턴 「이벤트마다 전체 부트스트랩」). 메타·통화 신호(이유 없음)는 아래 지금 동작.
         */
        if (reason === "reconnect" || reason === "fallback") {
          /**
           * F2 (개정안 §15): 끊긴 동안 온 상대 읽음은 실시간으로 다시 오지 않는다 — 내 마지막 확정 메시지가 아직
           * 안 읽힘일 때만 스냅샷 1번(새 메시지 여부와 무관). 폴백은 끊김 1번당 처음 1번, 재연결이 오면 다시 허용.
           */
          if (reason === "reconnect") readStateFallbackDoneRef.current = false;
          else if (readStateFallbackDoneRef.current) return;
          /** 감사 1: 따라잡기 병합(setRoomMessages)이 반영된 뒤의 행으로 판정 — 다음 작업 틱까지 기다린다 */
          if (mergedNewMessages) await new Promise<void>((r) => setTimeout(r, 0));
          const snap = snapshotRef.current;
          if (
            snap &&
            roomHasOutboundAwaitingRead({
              roomType: snap.room.roomType,
              rows: roomMessagesRef.current,
              readReceipt: snap.readReceipt ?? null,
              fallbackRows: snap.messages,
            })
          ) {
            /**
             * 실기 (b) 2026-11-27 00:36 PHT: 답장이 함께 병합되면 refresh 관리 단계가 「로컬 스냅샷 충분」
             * (`local_snapshot_sufficient`)으로 요청을 버렸다 — 읽음 커서는 스냅샷에만 있으므로 네트워크를 강제한다
             * (`read_cursor_missing_silent` 와 같은 방식). 재연결 묶음이 잇따라 오면 3초 안 중복은 1번만.
             */
            const nowMs = Date.now();
            if (nowMs - readStateRefreshAtRef.current < 3_000) return;
            readStateRefreshAtRef.current = nowMs;
            if (reason === "fallback") readStateFallbackDoneRef.current = true;
            void refresh(true, { forceSilentNetwork: true, triggerReason: "reconnect_read_state" });
          }
          return;
        }
        /**
         * 신규 메시지는 `after=` 증분·ingest 로 이미 반영됐으면 silent_delta(full) 생략.
         * 상대 mark_read·참가자 메타만 온 경우(증분 false)는 `silent_delta` 로 읽음·unread 만 맞춘다.
         */
        if (!mergedNewMessages) {
          void refresh(true, { triggerReason: "realtime_on_refresh" });
        }
      })();
    },
  });

  if (phase1PerfTrack) endTradePhase1BreakdownSection("realtime_prepare");

  useMessengerRoomBumpBroadcastSubscription({
    roomId,
    streamRoomId,
    roomReadyForRealtime,
    snapshot,
    initialServerSnapshot,
    snapshotRef,
    roomMembersDisplayRef,
    remoteBumpCatchUpRafRef,
    lastRemoteBumpDedupeRef,
    roomMessagesRef,
    setRoomMessages,
    catchUpAfterRemoteBump,
  });

  useMessengerRoomFriendshipSync({
    roomId,
    roomReadyForRealtime,
    snapshot,
    setSnapshot,
    refresh,
  });

  useMessengerRoomCanonicalRouteReplaceEffect({
    roomId,
    router,
    searchParams,
    snapshot,
  });

  useLayoutEffect(() => {
    roomLoadingRef.current = loading;
    readPhase1OverlayBlockedRef.current =
      activeSheet != null ||
      messageActionItem != null ||
      callStubSheet != null ||
      infoSheetFocus != null ||
      memberActionTarget != null;
  }, [loading, activeSheet, messageActionItem, callStubSheet, infoSheetFocus, memberActionTarget]);

  const readGateVersion = useMemo(() => {
    const latestMessageId =
      roomMessages[roomMessages.length - 1]?.id ??
      snapshot?.messages?.[snapshot.messages.length - 1]?.id ??
      "";
    return [
      roomId,
      snapshot?.room.unreadCount ?? 0,
      latestMessageId,
      loading ? "loading" : "ready",
      activeSheet ?? "no-sheet",
      messageActionItem?.item.id ?? "no-message-action",
      callStubSheet?.item.id ?? "no-call-stub",
      infoSheetFocus ?? "no-info-focus",
      memberActionTarget?.id ?? "no-member-action",
    ].join("|");
  }, [
    roomId,
    snapshot?.room.unreadCount,
    snapshot?.messages,
    roomMessages,
    loading,
    activeSheet,
    messageActionItem?.item.id,
    callStubSheet?.item.id,
    infoSheetFocus,
    memberActionTarget?.id,
  ]);

  useMessengerRoomOpenMarkReadEffect({
    roomId,
    readerRoomId: streamRoomId,
    snapshotRef,
    roomOpenMarkReadRef,
    stickToBottomRef,
    roomMessagesRef,
    messagesViewportRef,
    readPhase1OverlayBlockedRef,
    roomLoadingRef,
    readGateVersion,
    peerTailMarkReadHintRef,
  });

  if (phase1PerfTrack) endTradePhase1BreakdownSection("read_state_init");

  useEffect(() => {
    if (!snapshot) {
      /** hydrate 중 snapshot 일시 null — 기존 timeline·cached seed 유지(빈 타임라인 flash 방지) */
      return;
    }
    if (roomMessagesRef.current === snapshot.messages && roomMessagesRef.current.length > 0) {
      recordRouteEntryMetric("messenger_room_entry", "initial_messages_merge_map_index_ms", 0);
      recordRouteEntryMetric("messenger_room_entry", "initial_messages_merge_dedupe_ms", 0);
      recordRouteEntryMetric("messenger_room_entry", "initial_messages_merge_normalize_ms", 0);
      recordRouteEntryMetric("messenger_room_entry", "initial_messages_merge_sort_ms", 0);
      recordRouteEntryElapsedMetricOnce("messenger_room_entry", "room_snapshot_messages_merge_applied_ms");
      recordCmRoomDomFirstMessageVisible({
        roomId,
        seedRowsCount: roomMessagesRef.current.length,
        fmrGateReason: "fallback_visible_rows",
        directLayout: false,
      });
      return;
    }
    setRoomMessages((prev) => {
      if ((snapshot.messages?.length ?? 0) === 0 && Boolean(snapshot.room.lastMessage?.trim()) && prev.length > 0) {
        /** hydrate wave 가 빈 messages[] 만 내려줄 때 기존 cached timeline 유지 */
        return prev;
      }
      if (prev.length === 0) {
        recordRouteEntryMetric("messenger_room_entry", "initial_messages_merge_map_index_ms", 0);
        recordRouteEntryMetric("messenger_room_entry", "initial_messages_merge_dedupe_ms", 0);
        recordRouteEntryMetric("messenger_room_entry", "initial_messages_merge_normalize_ms", 0);
        recordRouteEntryMetric("messenger_room_entry", "initial_messages_merge_sort_ms", 0);
      }
      const next = mergePrimedTimelineSeedIntoExisting({
        roomId: snapshot.room.id,
        prev,
        seed: snapshot.messages ?? [],
        historyFloorAt: snapshot.viewerHistoryFloorAt,
      });
      if (next.length > 0) {
        recordRouteEntryElapsedMetricOnce("messenger_room_entry", "room_snapshot_messages_merge_applied_ms");
        recordCmRoomDomFirstMessageVisible({
          roomId,
          seedRowsCount: next.length,
          fmrGateReason: "fallback_visible_rows",
          directLayout: false,
        });
      }
      if (roomMessagesTimelineFingerprint(prev) === roomMessagesTimelineFingerprint(next)) {
        return prev;
      }
      return next;
    });
  }, [snapshot]);

  useEffect(() => {
    if (roomMessages.length <= 0) return;
    messagesStateCommitCountRef.current += 1;
    recordRouteEntryMetric("messenger_room_entry", "messages_state_commit_count", messagesStateCommitCountRef.current);
  }, [roomMessages]);

  const { oldestLoadedMessageId, loadOlderMessages, hydrateFullOlderMessageHistory } =
    useMessengerRoomLoadOlderMessagesFetch({
    roomId,
    snapshot,
    snapshotRef,
    roomMessages,
    roomMessagesRef,
    setRoomMessages,
    messagesViewportRef,
    chatVirtualizerRef,
    olderMessagesExhaustedRef,
    loadOlderMessagesRef,
    hasMoreOlderMessages,
    hasMoreOlderMessagesRef,
    setHasMoreOlderMessages,
    loadingOlderMessages,
    setLoadingOlderMessages,
  });
  hasMoreOlderMessagesRef.current = hasMoreOlderMessages;

  useMessengerRoomEagerOlderHistoryHydration({
    roomId,
    snapshot,
    roomMessageCount: roomMessages.length,
    timelineViewportMounted,
    hydrateFullOlderMessageHistory,
  });

  useMessengerRoomLoadOlderMessagesIntersection({
    roomId,
    hasMoreOlderMessages,
    oldestLoadedMessageId,
    messagesViewportRef,
    topOlderSentinelRef,
    olderMessagesExhaustedRef,
    loadOlderMessagesRef,
  });

  const roomMembersDisplay = useMemo(() => {
    const tMemo0 = typeof performance !== "undefined" ? performance.now() : 0;
    if (!snapshot) {
      if (phase1PerfTrack) noteTradePhase1MemoWorkMs((typeof performance !== "undefined" ? performance.now() : 0) - tMemo0);
      return [];
    }
    if (phase1EntryLightPass) {
      if (phase1PerfTrack) noteTradePhase1MemoWorkMs((typeof performance !== "undefined" ? performance.now() : 0) - tMemo0);
      return snapshot.members;
    }
    const baseIds = new Set(snapshot.members.map((m) => m.id));
    const extra = pagedRoomMembers.filter((m) => !baseIds.has(m.id));
    const merged = [...snapshot.members, ...extra];
    if (phase1PerfTrack) noteTradePhase1MemoWorkMs((typeof performance !== "undefined" ? performance.now() : 0) - tMemo0);
    return merged;
  }, [snapshot, pagedRoomMembers]);

  useEffect(() => {
    roomMembersDisplayRef.current = roomMembersDisplay;
    if (roomMembersDisplay.length <= 0) return;
    profilesStateCommitCountRef.current += 1;
    recordRouteEntryMetric("messenger_room_entry", "profiles_state_commit_count", profilesStateCommitCountRef.current);
  }, [roomMembersDisplay]);

  useEffect(() => {
    if (!snapshot || snapshot.members.length <= 0) return;
    participantsStateCommitCountRef.current += 1;
    recordRouteEntryMetric(
      "messenger_room_entry",
      "participants_state_commit_count",
      participantsStateCommitCountRef.current
    );
  }, [snapshot]);

  const loadMoreRoomMembers = useCallback(async () => {
    if (membersListNextOffset === null || membersPagingBusy || !snapshot) return;
    const id = roomId?.trim();
    if (!id) return;
    setMembersPagingBusy(true);
    try {
      const res = await fetch(
        `${communityMessengerRoomMembersPath(id)}?offset=${membersListNextOffset}&limit=40`,
        { cache: "no-store", credentials: "include" }
      );
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        members?: CommunityMessengerProfileLite[];
        nextOffset?: number | null;
      };
      if (!res.ok || !json.ok || !Array.isArray(json.members)) return;
      setPagedRoomMembers((prev) => {
        const known = new Set([...snapshot.members, ...prev].map((m) => m.id));
        const next = [...prev];
        for (const m of json.members ?? []) {
          if (!known.has(m.id)) {
            known.add(m.id);
            next.push(m);
          }
        }
        return next;
      });
      setMembersListNextOffset(json.nextOffset ?? null);
    } finally {
      setMembersPagingBusy(false);
    }
  }, [membersListNextOffset, membersPagingBusy, roomId, snapshot]);

  /**
   * `membersDeferred` 방: 멤버 목록을 그리는 시트로 전환되는 순간에만 첫 `/members` 페이지를 요청.
   * 그룹 ⋮ 서랍(`menu`)도 「대화상대 N」 목록을 그린다 — 부트스트랩 일부 멤버만 그리면 N 과 행 수가 어긋난다
   * (2026-11-12 실기: 「대화상대 2」 에 1행). 방 진입 첫 화면(부트스트랩)은 그대로.
   */
  const roomTypeForMemberPaging = snapshot?.room.roomType;
  useEffect(() => {
    const listsMembers = (sheet: typeof activeSheet) =>
      sheet === "members" ||
      (sheet === "menu" && (roomTypeForMemberPaging === "private_group" || roomTypeForMemberPaging === "open_group"));
    const prev = prevActiveSheetRef.current;
    prevActiveSheetRef.current = activeSheet;
    if (!listsMembers(activeSheet)) return;
    if (listsMembers(prev)) return;
    if (!snapshot?.membersDeferred) return;
    if (membersListNextOffset === null) return;
    void loadMoreRoomMembers();
  }, [activeSheet, loadMoreRoomMembers, membersListNextOffset, roomTypeForMemberPaging, snapshot?.membersDeferred]);

  const inviteCandidates = useMemo(() => {
    if (phase1EntryLightPass) return [];
    const memberIds = new Set(roomMembersDisplay.map((member) => member.id));
    return friends.filter((friend) => !memberIds.has(friend.id));
  }, [friends, roomMembersDisplay, phase1EntryLightPass]);
  const filteredInviteCandidates = useMemo(() => {
    if (phase1EntryLightPass) return [];
    const keyword = inviteSearchQuery.trim().toLowerCase();
    if (!keyword) return inviteCandidates;
    return inviteCandidates.filter((friend) => {
      const haystack = [friend.label, friend.subtitle ?? ""].join(" ").toLowerCase();
      return haystack.includes(keyword);
    });
  }, [inviteCandidates, inviteSearchQuery, phase1EntryLightPass]);
  const selectedInviteCandidates = useMemo(() => {
    if (phase1EntryLightPass) return [];
    const inviteMap = new Map(inviteCandidates.map((friend) => [friend.id, friend]));
    return inviteIds.map((id) => inviteMap.get(id)).filter((friend): friend is CommunityMessengerProfileLite => Boolean(friend));
  }, [inviteCandidates, inviteIds, phase1EntryLightPass]);

  const dismissRoomSheet = useCallback(() => {
    setActiveSheet(null);
    setInfoSheetFocus(null);
    setRoomSearchQuery("");
    setInviteSearchQuery("");
    setInviteIds([]);
  }, []);

  /**
   * 채팅 P0-1: 파생 목록은 메시지가 바뀐 같은 렌더에서 계산 — 무거운 부착(`timelineHeavyLive`) 전에는 계산하지 않고,
   * 화면 반영은 예전과 같이 virtualizer 준비 후부터(준비 전 = 진입 가벼운 목록).
   */
  const timelineDerivedLive = useMessengerRoomDerivedMessageLists(
    roomMessages,
    hiddenCallStubIds,
    roomSearchQuery,
    timelineHeavyLive
  );
  const timelineHeavyBundle = timelineVirtualizer && timelineDerivedLive ? timelineDerivedLive : null;
  const messageSearchResults = timelineHeavyBundle?.messageSearchResults ?? CM_ROOM_EMPTY_MESSAGE_LIST;
  const mediaGalleryMessages = timelineHeavyBundle?.mediaGalleryMessages ?? CM_ROOM_EMPTY_MESSAGE_LIST;
  const linkThreadMessages = timelineHeavyBundle?.linkThreadMessages ?? CM_ROOM_EMPTY_MESSAGE_LIST;
  const displayRoomMessagesBootstrap = useMemo(() => {
    const tMemo0 = typeof performance !== "undefined" ? performance.now() : 0;
    const filtered = roomMessages.filter(
      (m) =>
        !(
          m.messageType === "call_stub" &&
          callStubHiddenKeys(m).some((key) => hiddenCallStubIds.has(key))
        )
    );
    const result = phase1EntryLightPass
      ? filtered
      : finalizeStoreOrderChatDisplayMessages(filtered);
    if (phase1PerfTrack) noteTradePhase1MemoWorkMs((typeof performance !== "undefined" ? performance.now() : 0) - tMemo0);
    return result;
  }, [hiddenCallStubIds, roomMessages, phase1EntryLightPass, phase1PerfTrack]);
  if (phase1PerfTrack) endTradePhase1BreakdownSection("messages_normalize");
  const displayRoomMessages =
    timelineHeavyBundle?.displayRoomMessages ?? displayRoomMessagesBootstrap;
  useEffect(() => {
    const rid = roomId.trim();
    if (!rid) return;
    pushCmR8PerfEvent(rid, "phase1_rows_display_count", {
      phase1_seed_message_count: roomMessages.length,
      bootstrap_message_count: snapshot?.messages?.length ?? 0,
      display_message_count: displayRoomMessages.length,
    });
  }, [displayRoomMessages.length, roomId, roomMessages.length, snapshot?.messages?.length]);
  const fileMessages = timelineHeavyBundle?.fileMessages ?? CM_ROOM_EMPTY_MESSAGE_LIST;
  const managementEventMessages = timelineHeavyBundle?.managementEventMessages ?? CM_ROOM_EMPTY_MESSAGE_LIST;
  const photoMessageCount = timelineHeavyBundle?.photoMessageCount ?? 0;
  const voiceMessageCount = timelineHeavyBundle?.voiceMessageCount ?? 0;
  const fileMessageCount = timelineHeavyBundle?.fileMessageCount ?? 0;
  const linkMessageCount = timelineHeavyBundle?.linkMessageCount ?? 0;
  const chatVirtualizer = (timelineHeavyBundle ? timelineVirtualizer : null) ?? CM_ROOM_EMPTY_VIRTUALIZER_STUB;

  useEffect(() => {
    chatVirtualizerRef.current = (timelineHeavyBundle ? timelineVirtualizer : null) as typeof chatVirtualizerRef.current;
  }, [timelineHeavyBundle, timelineVirtualizer]);

  const tradeDockScrollAnchorEnabled = useMemo(() => {
    const room = snapshot?.room;
    const meta = room?.contextMeta;
    if (!room || room.roomType !== "direct" || !meta || meta.kind !== "trade") return false;
    const pcid = typeof meta.productChatId === "string" ? meta.productChatId.trim() : "";
    return pcid.length > 0;
  }, [snapshot?.room]);

  const storeOrderDockScrollAnchorEnabled = useMemo(() => {
    const room = snapshot?.room;
    const meta = room?.contextMeta;
    if (!room || room.roomType !== "direct" || !meta || meta.kind !== "delivery") return false;
    const orderId = typeof meta.storeOrderId === "string" ? meta.storeOrderId.trim() : "";
    return orderId.length > 0;
  }, [snapshot?.room]);

  const scrollMessengerToBottomRef = useRef<
    (req?: { reason?: string; force?: boolean }) => void
  >(() => {});

  const {
    scrollMessengerToBottom,
    scrollMessengerToMessage,
    updateStickToBottomFromScroll,
  } = useMessengerRoomReaderScrollBottom({
    roomId,
    /** 읽기 상태 저장소 키 = 정규 스트림 id(Timeline·「↓」·실시간 수신과 같은 키) */
    readerRoomId: streamRoomId,
    activeSheet,
    stickToBottomRef,
    messagesViewportRef,
    messageEndRef,
    /** Must match virtualizer row list — raw seed includes filtered stubs. */
    roomMessages: displayRoomMessages,
    virtualizer: chatVirtualizer,
    messageCount: displayRoomMessages.length,
    deferEntryScrollToDeliveryDirectTimeline: storeOrderDockScrollAnchorEnabled,
    timelineViewportMounted,
    timelineHeavyReady: Boolean(timelineHeavyBundle),
    loadingOlderMessages,
    timelineInitialLoadComplete,
    unreadCount: snapshot?.room.unreadCount ?? 0,
    lastReadMessageId: snapshot?.viewerLastReadMessageId ?? null,
  });
  scrollMessengerToBottomRef.current = scrollMessengerToBottom;

  useEffect(() => {
    urlDeepLinkMessageHandledRef.current = "";
  }, [roomId]);

  useEffect(() => {
    const id = roomId?.trim();
    if (!id) {
      setHiddenCallStubIds(new Set());
      return;
    }
    const key = `cm_hidden_call_stubs:${id}`;
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        setHiddenCallStubIds(
          new Set(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [])
        );
      } else {
        setHiddenCallStubIds(new Set());
      }
    } catch {
      setHiddenCallStubIds(new Set());
    }
  }, [roomId]);
  const groupAdminCount = useMemo(
    () =>
      phase1EntryLightPass
        ? 0
        : roomMembersDisplay.filter(
            (member) =>
              member.memberRole === "admin" &&
              (!snapshot?.room.ownerUserId || !messengerUserIdsEqual(member.id, snapshot.room.ownerUserId))
          ).length,
    [snapshot?.room.ownerUserId, roomMembersDisplay, phase1EntryLightPass]
  );
  const aliasProfileCount = useMemo(
    () =>
      phase1EntryLightPass
        ? 0
        : roomMembersDisplay.filter((member) => member.identityMode === "alias").length,
    [roomMembersDisplay, phase1EntryLightPass]
  );
  const sortedMembers = useMemo(() => {
    const tMemo0 = typeof performance !== "undefined" ? performance.now() : 0;
    if (!snapshot) {
      if (phase1PerfTrack) noteTradePhase1MemoWorkMs((typeof performance !== "undefined" ? performance.now() : 0) - tMemo0);
      return [];
    }
    if (phase1EntryLightPass) {
      if (phase1PerfTrack) noteTradePhase1MemoWorkMs((typeof performance !== "undefined" ? performance.now() : 0) - tMemo0);
      return roomMembersDisplay;
    }
    const sorted = [...roomMembersDisplay].sort((left, right) => {
      const rank = (member: CommunityMessengerProfileLite) => {
        const isMemberOwner = Boolean(snapshot.room.ownerUserId && messengerUserIdsEqual(member.id, snapshot.room.ownerUserId));
        if (isMemberOwner) return 0;
        if (member.memberRole === "admin") return 1;
        if (messengerUserIdsEqual(member.id, snapshot.viewerUserId)) return 2;
        return 3;
      };
      const rankDiff = rank(left) - rank(right);
      if (rankDiff !== 0) return rankDiff;
      return left.label.localeCompare(right.label, "ko");
    });
    if (phase1PerfTrack) noteTradePhase1MemoWorkMs((typeof performance !== "undefined" ? performance.now() : 0) - tMemo0);
    return sorted;
  }, [snapshot, roomMembersDisplay, phase1EntryLightPass, phase1PerfTrack]);
  if (phase1PerfTrack) endTradePhase1BreakdownSection("participants_normalize");
  const scrollToRoomMessage = useCallback(
    (messageId: string, opts?: { align?: "start" | "center" | "end" | "auto"; animate?: boolean }) => {
      dismissRoomSheet();
      scrollMessengerToMessage(messageId, opts);
    },
    [dismissRoomSheet, scrollMessengerToMessage]
  );

  const clearTimelineMessageHighlight = useCallback(() => {
    if (timelineHighlightTimerRef.current != null) {
      clearTimeout(timelineHighlightTimerRef.current);
      timelineHighlightTimerRef.current = null;
    }
    setTimelineHighlightMessageId(null);
  }, []);

  const flashTimelineMessageHighlight = useCallback(
    (messageId: string) => {
      clearTimelineMessageHighlight();
      setTimelineHighlightMessageId(messageId);
      timelineHighlightTimerRef.current = window.setTimeout(() => {
        setTimelineHighlightMessageId(null);
        timelineHighlightTimerRef.current = null;
      }, 1800);
    },
    [clearTimelineMessageHighlight]
  );

  const focusTimelineMessage = useCallback(
    async (messageId: string) => {
      const mid = messageId.trim();
      if (!mid) return;
      dismissRoomSheet();
      const messageInList = () => roomMessagesRef.current.some((m) => m.id === mid);
      let guard = 0;
      while (!messageInList() && hasMoreOlderMessagesRef.current && !olderMessagesExhaustedRef.current && guard < 80) {
        guard += 1;
        await loadOlderMessages();
        for (let i = 0; i < 30; i += 1) {
          if (messageInList()) break;
          await new Promise<void>((r) => {
            window.setTimeout(r, 16);
          });
        }
      }
      if (!messageInList()) {
        showMessengerSnackbar(translateCmUi("nav_messenger_message_not_found"), { variant: "error" });
        return;
      }
      scrollToRoomMessage(mid);
      window.requestAnimationFrame(() => {
        flashTimelineMessageHighlight(mid);
      });
    },
    [dismissRoomSheet, flashTimelineMessageHighlight, loadOlderMessages, scrollToRoomMessage]
  );

  const urlDeepLinkMessageId = (searchParams.get("msg") ?? "").trim();
  useEffect(() => {
    if (!urlDeepLinkMessageId || loading || !snapshot) return;
    const key = `${streamRoomId}:${urlDeepLinkMessageId}`;
    if (urlDeepLinkMessageHandledRef.current === key) return;
    urlDeepLinkMessageHandledRef.current = key;
    void focusTimelineMessage(urlDeepLinkMessageId);
  }, [urlDeepLinkMessageId, loading, snapshot, streamRoomId, focusTimelineMessage]);

  const loadFriends = useCallback(async () => {
    if (friendsLoaded) return;
    const res = await fetch("/api/community-messenger/friends", { cache: "no-store" });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; friends?: CommunityMessengerProfileLite[] };
    setFriends(res.ok && json.ok ? json.friends ?? [] : []);
    setFriendsLoaded(true);
  }, [friendsLoaded]);
  if (phase1PerfTrack) {
    endTradePhase1BreakdownSection("memo_compute");
    finalizeTradePhase1Breakdown();
  }
  return {
  composerRestoreNonce,
  restoreComposerMessage,
  timelineHeavyLive,
  notifyTimelineViewportMounted,
  onTimelineHeavyReady,
  timelineHeavyHostInput: {
    roomId,
    displayRoomMessages: timelineDerivedLive?.displayRoomMessages ?? displayRoomMessagesBootstrap,
    messagesViewportRef,
    tradeDockScrollAnchorEnabled,
    storeOrderDockScrollAnchorEnabled,
    messageEndRef,
    stickToBottomRef,
    scrollMessengerToBottomRef,
  },
  roomId,
  streamRoomId,
  initialCallAction,
  initialCallSessionId,
  initialServerSnapshot,
  activeSheet,
  aliasProfileCount,
  autoAcceptInFlightRef,
  autoHandledSessionRef,
  busy,
  callActionFromUrl,
  callStubSheet,
  cameraInputRef,
  catchUpNewerMessages,
  chatVirtualizer,
  CM_SNAPSHOT_FIRST_PAGE,
  composerTextareaRef,
  notifyComposerTextareaVisibleForSeededBootstrap,
  readSeededSilentHoldGeneration,
  contextMetaFromUrlHandledRef,
  deferredMemberBootstrapRef,
  dismissRoomSheet,
  displayRoomMessages,
  fileInputRef,
  fileMessageCount,
  fileMessages,
  filteredInviteCandidates,
  friends,
  friendsLoaded,
  groupAdminCount,
  groupAllowAdminEditNotice,
  groupAllowAdminInvite,
  groupAllowAdminKick,
  groupAllowMemberCall,
  groupAllowMemberInvite,
  groupAllowMemberUpload,
  groupCallAutoAcceptNotice,
  groupHistorySectionRef,
  groupNoticeSectionRef,
  groupPermissionsSectionRef,
  hasMoreOlderMessages,
  hiddenCallStubIds,
  imageInputRef,
  infoSheetFocus,
  inviteCandidates,
  inviteIds,
  inviteSearchQuery,
  linkMessageCount,
  linkThreadMessages,
  loadedRef,
  loadFriends,
  loading,
  loadingOlderMessages,
  timelineInitialLoadComplete,
  timelineLoadFailed,
  retryTimelineLoad,
  loadMoreRoomMembers,
  loadOlderMessages,
  loadOlderMessagesRef,
  managedDirectCallError,
  managementEventMessages,
  mediaGalleryMessages,
  memberActionTarget,
  membersListNextOffset,
  membersPageInitializedRef,
  membersPagingBusy,
  message,
  messageActionItem,
  messageEndRef,
  messageLongPressItemRef,
  messageLongPressTimerRef,
    messageSearchResults,
    messagesViewportRef,
    olderMessagesExhaustedRef,
    oldestLoadedMessageId,
  openGroupDiscoverable,
  openGroupIdentityPolicy,
  openGroupJoinPolicy,
  openGroupMemberLimit,
  openGroupPassword,
  openGroupSummary,
  openGroupTitle,
  privateGroupTitle,
  outgoingDialLocked,
  outgoingDialSyncGuardRef,
  pagedRoomMembers,
  pathname,
  pendingMessageIdRef,
  photoMessageCount,
  prevActiveSheetRef,
  privateGroupNoticeDraft,
  refresh,
  replyToMessage,
  editingMessage,
  roomMembersDisplay,
  roomMembersDisplayRef,
  roomMessages,
  roomMessagesRef,
  roomOpenMarkReadRef,
  roomPreferences,
  roomReadyForRealtime,
  roomSearchQuery,
  router,
  scrollMessengerToBottom,
  scrollToRoomMessage,
  timelineHighlightMessageId,
  focusTimelineMessage,
  searchParams,
  selectedInviteCandidates,
  sessionIdFromUrl,
  setActiveSheet,
  setBusy,
  setCallStubSheet,
  setFriends,
  setFriendsLoaded,
  setGroupAllowAdminEditNotice,
  setGroupAllowAdminInvite,
  setGroupAllowAdminKick,
  setGroupAllowMemberCall,
  setGroupAllowMemberInvite,
  setGroupAllowMemberUpload,
  setGroupCallAutoAcceptNotice,
  setHasMoreOlderMessages,
  setHiddenCallStubIds,
  setInfoSheetFocus,
  setInviteIds,
  setInviteSearchQuery,
  setLoading,
  setLoadingOlderMessages,
  setManagedDirectCallError,
  setMemberActionTarget,
  setMembersListNextOffset,
  setMembersPagingBusy,
  setMessage,
  setMessageActionItem,
  setOpenGroupDiscoverable,
  setOpenGroupIdentityPolicy,
  setOpenGroupJoinPolicy,
  setOpenGroupMemberLimit,
  setOpenGroupPassword,
  setOpenGroupSummary,
  setOpenGroupTitle,
  setPrivateGroupTitle,
  setOutgoingDialLocked,
  setPagedRoomMembers,
  setPrivateGroupNoticeDraft,
  setReplyToMessage,
  setEditingMessage,
  setRoomMessages,
  setRoomPreferences,
  setRoomReadyForRealtime,
  setRoomSearchQuery,
  setSnapshot,
  sheetInfoFromUrlHandledRef,
  silentRoomRefreshAgainRef,
  silentRoomRefreshBusyRef,
  snapshot,
  snapshotRef,
  sortedMembers,
  stickToBottomRef,
  t,
  topOlderSentinelRef,
  tt,
  updateStickToBottomFromScroll,
  voiceMessageCount,
  };
}

