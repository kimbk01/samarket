"use client";

import type { MessengerPrivacyListsStatus } from "@/lib/community-messenger/home/use-community-messenger-home-bootstrap";
import {
  bumpMessengerRenderPerf,
  recordMessengerBootstrapFirstInteractive,
  recordMessengerBootstrapFirstListItemRender,
  recordMessengerBootstrapFullListRender,
  tryTrackFirstMenuListRender,
} from "@/lib/runtime/samarket-runtime-debug";
import {
  getCmClientFirstPaintActiveSessionId,
  markCmClientFirstPaint,
  recordCmLiteListPaneRenderForFirstPaint,
} from "@/lib/community-messenger/cm-client-first-paint-perf";
import {
  markCmClientMergeFirstRowRendered,
  markCmClientMergeInteractive,
  markCmClientMergeSkeletonRemoved,
  recordCmClientMergeListRenderMs,
  recordCmClientMergePaneRender,
} from "@/lib/community-messenger/cm-client-merge-breakdown";
import { memo, useLayoutEffect, useRef, type ReactElement } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { ChatHubListPanePending } from "@/components/community-messenger/MessengerHubPendingParts";
import { MessengerHomeSectionTabs } from "@/components/community-messenger/MessengerHomeSectionTabs";
import { MESSENGER_SPLIT_LIST_PANE_BORDER_CLASS } from "@/lib/ui/messenger-split-pane-layout";
import { inboxKindToChatListChip } from "@/lib/community-messenger/messenger-ia";
import { useIsMessengerSplitViewport } from "@/hooks/use-is-messenger-split-viewport";
import { shouldFreezeRoomListSubtree } from "@/lib/community-messenger/room/cm-room-list-render-pause";
import type { MessengerChatListVisual, MessengerMenuAnchorRect } from "@/components/community-messenger/MessengerChatListItem";
import { CommunityMessengerHomeMasterDetail } from "@/components/community-messenger/home/CommunityMessengerHomeMasterDetail";
import { MessengerArchiveSectionPanel } from "@/components/community-messenger/MessengerArchiveSectionPanel";
import { MessengerHomeMainSections } from "@/components/community-messenger/MessengerHomeMainSections";
import type {
  CommunityMessengerBootstrap,
  CommunityMessengerCallLog,
  CommunityMessengerProfileLite,
  CommunityMessengerRoomSummary,
} from "@/lib/community-messenger/types";
import {
  communityMessengerRoomSummaryListsDisplayEqual,
  messengerStringSetsEqual,
  roomListItemsDisplayEqual,
  type MessengerPillarSummary,
  type UnifiedRoomListItem,
} from "@/lib/community-messenger/use-community-messenger-home-state";
import { profileArraysReferenceEqual } from "@/lib/community-messenger/home/merge-bootstrap-lists-preserve-refs";
import { logCmMemoPropDiff, logCmMemoPropEqual } from "@/lib/community-messenger/dev/cm-event-loop-dev";
import type { MessengerFriendStateModel } from "@/lib/community-messenger/messenger-friend-model";
import type {
  MessengerArchiveSection,
  MessengerChatInboxFilter,
  MessengerChatKindFilter,
  MessengerChatListContext,
  MessengerMainSection,
} from "@/lib/community-messenger/messenger-ia";

type Props = {
  loading: boolean;
  /** critical 전 리스트 영역 스켈레톤 — `loading`(데이터 있는 새로고침 오버레이)과 분리 */
  listPlaceholder?: boolean;
  authRequired: boolean;
  data: CommunityMessengerBootstrap | null;
  actionError: string | null;
  mainSection: MessengerMainSection;
  onPrimarySectionChange: (next: MessengerMainSection) => void;
  openedSwipeItemId: string | null;
  openedMenuItemId: string | null;
  friendQuickMenuBlocksTabSwipeRef: React.MutableRefObject<boolean>;
  messengerOverlayGeneration: number;
  selectedArchiveSection: MessengerArchiveSection | null;
  isScrolling: boolean;
  resetMessengerTransientUi: () => void;
  notifyMessengerListScroll: () => void;
  openMessengerMenuItem: (id: string) => void;
  closeMessengerMenuItem: (id?: string) => void;
  setOpenedSwipeItemId: (id: string | null) => void;
  setSelectedArchiveSection: (section: MessengerArchiveSection | null) => void;
  sortedFriends: CommunityMessengerProfileLite[];
  friendSortEpochMs: number;
  friendStateModel: MessengerFriendStateModel;
  friendRequests?: import("@/lib/community-messenger/types").CommunityMessengerFriendRequest[];
  onFriendRequestsChanged?: (handledRequestId?: string) => void;
  busyId: string | null;
  onOpenFriendsManage: () => void;
  onOpenProfile: (profile: CommunityMessengerProfileLite) => void;
  toggleFavoriteFriend: (userId: string) => void;
  toggleHiddenFriend: (userId: string) => void;
  removeFriend: (userId: string) => void;
  toggleBlock: (userId: string) => void;
  privacyListsStatus: MessengerPrivacyListsStatus;
  retryPrivacyLists: () => void;
  onOpenArchivedChats: () => void;
  startDirectRoom: (userId: string) => void;
  onFriendRowCallStable: (userId: string) => void;
  getFriendDirectRoomMutedStable: (userId: string) => boolean | undefined;
  getFriendDirectRoomKindStable: (userId: string) => "trade" | "delivery" | null;
  friendNotificationsBusyStable: (userId: string) => boolean;
  onFriendToggleRoomMuteStable: (userId: string) => void;
  friendHasDirectRoomStable: (userId: string) => boolean;
  primaryListItems: UnifiedRoomListItem[];
  mutedListItems: UnifiedRoomListItem[];
  favoriteFriendIds: Set<string>;
  savedFriendIds?: Set<string>;
  handleMessengerHomeTogglePin: (room: CommunityMessengerRoomSummary) => void;
  handleMessengerHomeToggleMute: (room: CommunityMessengerRoomSummary) => void;
  handleMessengerHomeMarkRoomRead: (room: CommunityMessengerRoomSummary) => void;
  handleMessengerHomeToggleRoomArchive: (room: CommunityMessengerRoomSummary) => void;
  handleMessengerHomeLeaveRoom: (room: CommunityMessengerRoomSummary) => void;
  openRoomActions: (
    item: UnifiedRoomListItem,
    listContext: MessengerChatListContext,
    anchorRect: MessengerMenuAnchorRect | null
  ) => void;
  chatInboxFilter: MessengerChatInboxFilter;
  chatKindFilter: MessengerChatKindFilter;
  onChatListChipChange: (next: any) => void;
  openChatJoinedItems: UnifiedRoomListItem[];
  onOpenGroupCreateStable: () => void;
  /** 대화 탭 주 버튼 「새 대화」 */
  onOpenNewConversationStable?: () => void;
  pageError: string | null;
  loginRequiredText: string;
  retryText: string;
  onRetry: () => void;
  /** 인박스 진입 시점의 `?from=...` — 묶음 행이 서브 라우트로 진입할 때 보존. */
  entryOriginQuery?: string | null;
  /** 인박스 상단 거래·배달 묶음 행 — pillar 서브 라우트에서는 null */
  pillarSummaries?: { trade: MessengerPillarSummary; delivery: MessengerPillarSummary } | null;
  chatListVisual?: MessengerChatListVisual;
  bootstrapCalls?: CommunityMessengerCallLog[];
  callsHydrating?: boolean;
  onBootstrapCallsChange?: (calls: CommunityMessengerCallLog[]) => void;
  showSectionTabs?: boolean;
  /** 첫 불러오기 중이지만 목록이 오면 탭 줄을 그릴 화면 — 대기 그림에도 같은 높이의 탭 줄 자리를 둔다 */
  pendingSectionTabs?: boolean;
  splitLayoutMode?: "hub" | "list-only";
};

function communityMessengerHomeListPanePropsEqual(prev: Props, next: Props): boolean {
  const reasons: string[] = [];
  if (prev.loading !== next.loading) reasons.push("loading");
  if (prev.listPlaceholder !== next.listPlaceholder) reasons.push("listPlaceholder");
  if (prev.authRequired !== next.authRequired) reasons.push("authRequired");
  if (prev.actionError !== next.actionError) reasons.push("actionError");
  if (prev.mainSection !== next.mainSection) reasons.push("mainSection");
  if (prev.openedSwipeItemId !== next.openedSwipeItemId) reasons.push("openedSwipeItemId");
  if (prev.openedMenuItemId !== next.openedMenuItemId) reasons.push("openedMenuItemId");
  if (prev.messengerOverlayGeneration !== next.messengerOverlayGeneration) {
    reasons.push("messengerOverlayGeneration");
  }
  if (prev.selectedArchiveSection !== next.selectedArchiveSection) reasons.push("selectedArchiveSection");
  if (prev.isScrolling !== next.isScrolling) reasons.push("isScrolling");
  if (prev.busyId !== next.busyId) reasons.push("busyId");
  if (prev.chatInboxFilter !== next.chatInboxFilter) reasons.push("chatInboxFilter");
  if (prev.chatKindFilter !== next.chatKindFilter) reasons.push("chatKindFilter");
  if (prev.pageError !== next.pageError) reasons.push("pageError");
  if (prev.loginRequiredText !== next.loginRequiredText) reasons.push("loginRequiredText");
  if (prev.retryText !== next.retryText) reasons.push("retryText");
  if (prev.entryOriginQuery !== next.entryOriginQuery) reasons.push("entryOriginQuery");
  if (prev.pillarSummaries !== next.pillarSummaries) reasons.push("pillarSummaries");
  if (prev.chatListVisual !== next.chatListVisual) reasons.push("chatListVisual");
  if (prev.callsHydrating !== next.callsHydrating) reasons.push("callsHydrating");
  if (prev.showSectionTabs !== next.showSectionTabs) reasons.push("showSectionTabs");
  if (prev.pendingSectionTabs !== next.pendingSectionTabs) reasons.push("pendingSectionTabs");
  if (prev.splitLayoutMode !== next.splitLayoutMode) reasons.push("splitLayoutMode");
  if (!roomListItemsDisplayEqual(prev.primaryListItems, next.primaryListItems)) {
    reasons.push("primaryListItems");
  }
  if (!roomListItemsDisplayEqual(prev.mutedListItems, next.mutedListItems)) {
    reasons.push("mutedListItems");
  }
  if (!roomListItemsDisplayEqual(prev.openChatJoinedItems, next.openChatJoinedItems)) {
    reasons.push("openChatJoinedItems");
  }
  if (!messengerStringSetsEqual(prev.favoriteFriendIds, next.favoriteFriendIds)) {
    reasons.push("favoriteFriendIds");
  }
  if (!prev.data || !next.data) {
    if (prev.data !== next.data) reasons.push("data.null");
  } else if (
    prev.data.me !== next.data.me ||
    !communityMessengerRoomSummaryListsDisplayEqual(prev.data.chats, next.data.chats) ||
    !communityMessengerRoomSummaryListsDisplayEqual(prev.data.groups, next.data.groups) ||
    !profileArraysReferenceEqual(prev.data.friends, next.data.friends) ||
    prev.data.requests !== next.data.requests ||
    prev.data.calls !== next.data.calls ||
    prev.data.deferredCallLog !== next.data.deferredCallLog
  ) {
    reasons.push("data.lists");
  }
  if (!profileArraysReferenceEqual(prev.sortedFriends, next.sortedFriends)) reasons.push("sortedFriends");
  if (prev.friendStateModel !== next.friendStateModel) reasons.push("friendStateModel");
  if (prev.bootstrapCalls !== next.bootstrapCalls) {
    if ((prev.bootstrapCalls ?? []).length !== (next.bootstrapCalls ?? []).length) {
      reasons.push("bootstrapCalls.length");
    } else {
      const a = prev.bootstrapCalls ?? [];
      const b = next.bootstrapCalls ?? [];
      for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) {
          reasons.push("bootstrapCalls.rowRef");
          break;
        }
      }
    }
  }
  if (prev.onPrimarySectionChange !== next.onPrimarySectionChange) reasons.push("onPrimarySectionChange");
  if (prev.resetMessengerTransientUi !== next.resetMessengerTransientUi) reasons.push("resetMessengerTransientUi");
  if (prev.notifyMessengerListScroll !== next.notifyMessengerListScroll) reasons.push("notifyMessengerListScroll");
  if (prev.openMessengerMenuItem !== next.openMessengerMenuItem) reasons.push("openMessengerMenuItem");
  if (prev.closeMessengerMenuItem !== next.closeMessengerMenuItem) reasons.push("closeMessengerMenuItem");
  if (prev.setOpenedSwipeItemId !== next.setOpenedSwipeItemId) reasons.push("setOpenedSwipeItemId");
  if (prev.setSelectedArchiveSection !== next.setSelectedArchiveSection) reasons.push("setSelectedArchiveSection");
  if (prev.onOpenFriendsManage !== next.onOpenFriendsManage) {
    reasons.push("onOpenFriendsManage");
  }
  if (prev.onOpenProfile !== next.onOpenProfile) reasons.push("onOpenProfile");
  if (prev.toggleFavoriteFriend !== next.toggleFavoriteFriend) reasons.push("toggleFavoriteFriend");
  if (prev.toggleHiddenFriend !== next.toggleHiddenFriend) reasons.push("toggleHiddenFriend");
  if (prev.removeFriend !== next.removeFriend) reasons.push("removeFriend");
  if (prev.toggleBlock !== next.toggleBlock) reasons.push("toggleBlock");
  if (prev.privacyListsStatus !== next.privacyListsStatus) reasons.push("privacyListsStatus");
  if (prev.retryPrivacyLists !== next.retryPrivacyLists) reasons.push("retryPrivacyLists");
  if (prev.onOpenArchivedChats !== next.onOpenArchivedChats) reasons.push("onOpenArchivedChats");
  if (prev.startDirectRoom !== next.startDirectRoom) reasons.push("startDirectRoom");
  if (prev.onFriendRowCallStable !== next.onFriendRowCallStable) {
    reasons.push("onFriendRowCallStable");
  }
  if (prev.getFriendDirectRoomMutedStable !== next.getFriendDirectRoomMutedStable) {
    reasons.push("getFriendDirectRoomMutedStable");
  }
  if (prev.getFriendDirectRoomKindStable !== next.getFriendDirectRoomKindStable) {
    reasons.push("getFriendDirectRoomKindStable");
  }
  if (prev.friendNotificationsBusyStable !== next.friendNotificationsBusyStable) {
    reasons.push("friendNotificationsBusyStable");
  }
  if (prev.onFriendToggleRoomMuteStable !== next.onFriendToggleRoomMuteStable) {
    reasons.push("onFriendToggleRoomMuteStable");
  }
  if (prev.friendHasDirectRoomStable !== next.friendHasDirectRoomStable) reasons.push("friendHasDirectRoomStable");
  if (prev.handleMessengerHomeTogglePin !== next.handleMessengerHomeTogglePin) {
    reasons.push("handleMessengerHomeTogglePin");
  }
  if (prev.handleMessengerHomeToggleMute !== next.handleMessengerHomeToggleMute) {
    reasons.push("handleMessengerHomeToggleMute");
  }
  if (prev.handleMessengerHomeMarkRoomRead !== next.handleMessengerHomeMarkRoomRead) {
    reasons.push("handleMessengerHomeMarkRoomRead");
  }
  if (prev.handleMessengerHomeToggleRoomArchive !== next.handleMessengerHomeToggleRoomArchive) {
    reasons.push("handleMessengerHomeToggleRoomArchive");
  }
  if (prev.handleMessengerHomeLeaveRoom !== next.handleMessengerHomeLeaveRoom) {
    reasons.push("handleMessengerHomeLeaveRoom");
  }
  if (prev.openRoomActions !== next.openRoomActions) reasons.push("openRoomActions");
  if (prev.onChatListChipChange !== next.onChatListChipChange) reasons.push("onChatListChipChange");
  if (prev.onOpenGroupCreateStable !== next.onOpenGroupCreateStable) reasons.push("onOpenGroupCreateStable");
  if (prev.onOpenNewConversationStable !== next.onOpenNewConversationStable) {
    reasons.push("onOpenNewConversationStable");
  }
  if (prev.onRetry !== next.onRetry) reasons.push("onRetry");
  if (prev.friendQuickMenuBlocksTabSwipeRef !== next.friendQuickMenuBlocksTabSwipeRef) {
    reasons.push("friendQuickMenuBlocksTabSwipeRef");
  }

  if (reasons.length > 0) {
    logCmMemoPropDiff("CommunityMessengerHomeListPane", next.mainSection, reasons);
    return false;
  }
  logCmMemoPropEqual("CommunityMessengerHomeListPane", next.mainSection);
  return true;
}

export const CommunityMessengerHomeListPane = memo(function CommunityMessengerHomeListPane(props: Props) {
  const { t } = useI18n();
  const frozenTreeRef = useRef<ReactElement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const listFrozen =
    props.splitLayoutMode !== "list-only" && shouldFreezeRoomListSubtree();
  const canRenderList = !props.authRequired && Boolean(props.data);
  const listHold = Boolean(props.listPlaceholder);
  const showRefreshingOverlay = props.loading && canRenderList;
  const showCompactSkeleton = (props.loading || listHold) && !canRenderList && !props.authRequired;
  /**
   * 대기 그림의 탭 줄 수 = 목록이 온 뒤 실제 화면과 같은 조건 (재감사 2026-12-04):
   * - 대화·친구·통화 줄: `MessengerHomeMainSections` showTabsRow (휴대폰 보관함은 없음)
   * - 전체·거래·주문 줄: `MessengerChatsScreen` showPillarSummaryRows (대화 + 칩 「전체」 + 요약 있음)
   */
  const isSplitViewportForPending = useIsMessengerSplitViewport();
  const pendingTabRows: 0 | 1 | 2 =
    !props.pendingSectionTabs || (props.mainSection === "archive" && !isSplitViewportForPending) ? 0
    : props.mainSection === "chats" &&
        props.pillarSummaries != null &&
        inboxKindToChatListChip(props.chatInboxFilter, props.chatKindFilter) === "all"
      ? 2
      : 1;

  if (getCmClientFirstPaintActiveSessionId()) {
    recordCmLiteListPaneRenderForFirstPaint();
  }
  recordCmClientMergePaneRender();
  const isPillarChatList = props.chatListVisual === "trade" || props.chatListVisual === "delivery";
  /** 거래/주문 허브 우→좌 enter 는 `/trade-chats`·`/delivery-chats` layout SSOT — 여기 중복 금지 */

  useLayoutEffect(() => {
    if (listFrozen) return;
    const frame = frameRef.current;
    if (!frame) return;
    const rowSelector = '[data-messenger-chat-row="true"]';
    const skeletonSelector = "[data-cm-home-skeleton]";
    const unreadBadgeSelector = "[data-cm-unread-badge='true']";

    const probeFirstPaintDom = () => {
      const trackingLite = Boolean(getCmClientFirstPaintActiveSessionId());
      const tProbe0 = typeof performance !== "undefined" ? performance.now() : 0;
      const rowCount = frame.querySelectorAll(rowSelector).length;
      if (rowCount > 0) {
        recordMessengerBootstrapFirstListItemRender();
        if (trackingLite) markCmClientFirstPaint("first_room_row_rendered");
        markCmClientMergeFirstRowRendered();
        if (rowCount >= props.primaryListItems.length) {
          recordMessengerBootstrapFullListRender();
        }
      }
      if (!frame.querySelector(skeletonSelector)) {
        if (trackingLite) markCmClientFirstPaint("skeleton_removed");
        markCmClientMergeSkeletonRemoved();
      }
      if (frame.querySelector(unreadBadgeSelector)) {
        if (trackingLite) markCmClientFirstPaint("unread_badge_rendered");
      }
      const interactiveTarget =
        frame.querySelector('[data-messenger-chat-row="true"] a[href*="/community-messenger/rooms/"]') ??
        frame.querySelector('[data-messenger-chat-row="true"] [role="button"]') ??
        frame.querySelector('[data-messenger-chat-row="true"]');
      if (interactiveTarget instanceof HTMLElement) {
        recordMessengerBootstrapFirstInteractive();
        if (trackingLite) markCmClientFirstPaint("list_interactive");
        markCmClientMergeInteractive();
      }
      if (typeof performance !== "undefined") {
        recordCmClientMergeListRenderMs(Math.round(performance.now() - tProbe0));
      }
    };

    if (!canRenderList || !props.data) {
      if (!listHold && !props.authRequired && !frame.querySelector(skeletonSelector)) {
        if (getCmClientFirstPaintActiveSessionId()) markCmClientFirstPaint("skeleton_removed");
      }
      return;
    }

    probeFirstPaintDom();
    if (typeof requestAnimationFrame !== "function") return;
    let raf1 = 0;
    let raf2 = 0;
    raf1 = requestAnimationFrame(() => {
      probeFirstPaintDom();
      raf2 = requestAnimationFrame(() => {
        probeFirstPaintDom();
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [listFrozen, canRenderList, props.data, props.primaryListItems.length, listHold, props.authRequired]);

  if (listFrozen) {
    if (frozenTreeRef.current) return frozenTreeRef.current;
    /**
     * DO NOT: empty min-h placeholder.
     * 방→목록 복귀 시 Home 재마운트 + freeze 잔존이면 frozenTree 없이 흰 「목록 형태」만 보였음.
     * freeze 스냅샷 없으면 정상 목록 렌더로 진행.
     */
  }

  bumpMessengerRenderPerf("messenger_home_list_render");
  tryTrackFirstMenuListRender();

  const tree = (
    <>
      <div
        ref={frameRef}
        className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
        data-cm-home-frame="true"
        data-cm-pillar-list={isPillarChatList ? props.chatListVisual : undefined}
        data-cm-home-state={
          canRenderList
            ? showRefreshingOverlay
              ? "list-refreshing"
              : "list-ready"
            : showCompactSkeleton
              ? "skeleton"
              : props.authRequired
                ? "auth-required"
                : "empty"
        }
      >
        {canRenderList && props.data ? (
          <div
            data-cm-home-list-mounted="true"
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          >
            {props.splitLayoutMode === "list-only" ? (
              <MessengerHomeMainSections
                mainSection={props.mainSection}
                openedSwipeItemId={props.openedSwipeItemId}
                openedMenuItemId={props.openedMenuItemId}
                friendQuickMenuBlocksTabSwipeRef={props.friendQuickMenuBlocksTabSwipeRef}
                messengerOverlayGeneration={props.messengerOverlayGeneration}
                selectedArchiveSection={props.selectedArchiveSection}
                pendingCallTarget={null}
                isScrolling={props.isScrolling}
                onResetTransientUi={props.resetMessengerTransientUi}
                onListScrollStart={props.notifyMessengerListScroll}
                onOpenMenuItem={props.openMessengerMenuItem}
                onCloseMenuItem={props.closeMessengerMenuItem}
                onOpenSwipeItem={props.setOpenedSwipeItemId}
                onSelectArchiveSection={props.setSelectedArchiveSection}
                me={props.data.me}
                viewerUserId={props.data.me?.id ?? null}
                sortedFriends={props.sortedFriends}
                friendSortEpochMs={props.friendSortEpochMs}
                friendStateModel={props.friendStateModel}
                friendRequests={props.friendRequests}
                onFriendRequestsChanged={props.onFriendRequestsChanged}
                busyId={props.busyId}
                onOpenFriendsManage={props.onOpenFriendsManage}
                onOpenProfile={props.onOpenProfile}
                onToggleFavoriteFriend={props.toggleFavoriteFriend}
                onFriendSwipeHide={props.toggleHiddenFriend}
                onFriendSwipeRemove={props.removeFriend}
                onFriendSwipeBlock={props.toggleBlock}
                privacyListsStatus={props.privacyListsStatus}
                onRetryPrivacyLists={props.retryPrivacyLists}
                onOpenArchivedChats={props.onOpenArchivedChats}
                onFriendRowChat={props.startDirectRoom}
                onFriendRowCall={props.onFriendRowCallStable}
                getFriendDirectRoomMuted={props.getFriendDirectRoomMutedStable}
                onFriendToggleRoomMute={props.onFriendToggleRoomMuteStable}
                getFriendDirectRoomKind={props.getFriendDirectRoomKindStable}
                friendNotificationsBusy={props.friendNotificationsBusyStable}
                friendHasDirectRoom={props.friendHasDirectRoomStable}
                primaryListItems={props.primaryListItems}
                mutedListItems={props.mutedListItems}
                favoriteFriendIds={props.favoriteFriendIds}
                savedFriendIds={props.savedFriendIds}
                onTogglePin={props.handleMessengerHomeTogglePin}
                onToggleMute={props.handleMessengerHomeToggleMute}
                onMarkRead={props.handleMessengerHomeMarkRoomRead}
                onToggleArchive={props.handleMessengerHomeToggleRoomArchive}
                onLeaveRoom={props.handleMessengerHomeLeaveRoom}
                onOpenRoomActions={props.openRoomActions}
                chatInboxFilter={props.chatInboxFilter}
                chatKindFilter={props.chatKindFilter}
                onChatListChipChange={props.onChatListChipChange}
                openChatJoinedItems={props.openChatJoinedItems}
                onOpenGroupCreate={props.onOpenGroupCreateStable}
                onOpenNewConversation={props.onOpenNewConversationStable}
                entryOriginQuery={props.entryOriginQuery}
                pillarSummaries={props.pillarSummaries}
                chatListVisual={props.chatListVisual}
                bootstrapCalls={props.bootstrapCalls}
                callsHydrating={props.callsHydrating}
                onBootstrapCallsChange={props.onBootstrapCallsChange}
                showSectionTabs={props.showSectionTabs}
                onPrimarySectionChange={props.onPrimarySectionChange}
                archiveDetailExternal={false}
              />
            ) : (
            <CommunityMessengerHomeMasterDetail
              showDetail={
                props.mainSection === "archive" && props.selectedArchiveSection != null
              }
              reserveBottomNavClearance
              detail={
                props.mainSection === "archive" && props.selectedArchiveSection != null ? (
                  <MessengerArchiveSectionPanel
                    section={props.selectedArchiveSection}
                    archivedItems={props.primaryListItems}
                    mutedItems={props.mutedListItems}
                    friendStateModel={props.friendStateModel}
                    busyId={props.busyId}
                    onToggleHiddenFriend={props.toggleHiddenFriend}
                    onToggleBlock={props.toggleBlock}
                    privacyListsStatus={props.privacyListsStatus}
                    onRetryPrivacyLists={props.retryPrivacyLists}
                    chatsProps={{
                      viewerUserId: props.data.me?.id ?? null,
                      favoriteFriendIds: props.favoriteFriendIds,
                      savedFriendIds: props.savedFriendIds,
                      busyId: props.busyId,
                      onTogglePin: props.handleMessengerHomeTogglePin,
                      onToggleMute: props.handleMessengerHomeToggleMute,
                      onMarkRead: props.handleMessengerHomeMarkRoomRead,
                      onToggleArchive: props.handleMessengerHomeToggleRoomArchive,
                      onLeaveRoom: props.handleMessengerHomeLeaveRoom,
                      onOpenRoomActions: props.openRoomActions,
                      chatListChip: "all",
                      onChatListChipChange: props.onChatListChipChange,
                      openedSwipeItemId: props.openedSwipeItemId,
                      onOpenSwipeItem: props.setOpenedSwipeItemId,
                      onCloseMenuItem: props.closeMessengerMenuItem,
                      onResetTransientUi: props.resetMessengerTransientUi,
                      onListScrollStart: props.notifyMessengerListScroll,
                    }}
                    showTitle
                  />
                ) : undefined
              }
              list={
                <MessengerHomeMainSections
              mainSection={props.mainSection}
              openedSwipeItemId={props.openedSwipeItemId}
              openedMenuItemId={props.openedMenuItemId}
              friendQuickMenuBlocksTabSwipeRef={props.friendQuickMenuBlocksTabSwipeRef}
              messengerOverlayGeneration={props.messengerOverlayGeneration}
              selectedArchiveSection={props.selectedArchiveSection}
              pendingCallTarget={null}
              isScrolling={props.isScrolling}
              onResetTransientUi={props.resetMessengerTransientUi}
              onListScrollStart={props.notifyMessengerListScroll}
              onOpenMenuItem={props.openMessengerMenuItem}
              onCloseMenuItem={props.closeMessengerMenuItem}
              onOpenSwipeItem={props.setOpenedSwipeItemId}
              onSelectArchiveSection={props.setSelectedArchiveSection}
              me={props.data.me}
              viewerUserId={props.data.me?.id ?? null}
              sortedFriends={props.sortedFriends}
              friendSortEpochMs={props.friendSortEpochMs}
              friendStateModel={props.friendStateModel}
              friendRequests={props.friendRequests}
              onFriendRequestsChanged={props.onFriendRequestsChanged}
              busyId={props.busyId}
              onOpenFriendsManage={props.onOpenFriendsManage}
              onOpenProfile={props.onOpenProfile}
              onToggleFavoriteFriend={props.toggleFavoriteFriend}
              onFriendSwipeHide={props.toggleHiddenFriend}
              onFriendSwipeRemove={props.removeFriend}
              onFriendSwipeBlock={props.toggleBlock}
                privacyListsStatus={props.privacyListsStatus}
                onRetryPrivacyLists={props.retryPrivacyLists}
                onOpenArchivedChats={props.onOpenArchivedChats}
              onFriendRowChat={props.startDirectRoom}
              onFriendRowCall={props.onFriendRowCallStable}
              getFriendDirectRoomMuted={props.getFriendDirectRoomMutedStable}
              getFriendDirectRoomKind={props.getFriendDirectRoomKindStable}
              friendNotificationsBusy={props.friendNotificationsBusyStable}
              onFriendToggleRoomMute={props.onFriendToggleRoomMuteStable}
              friendHasDirectRoom={props.friendHasDirectRoomStable}
              primaryListItems={props.primaryListItems}
              mutedListItems={props.mutedListItems}
              favoriteFriendIds={props.favoriteFriendIds}
              savedFriendIds={props.savedFriendIds}
              onTogglePin={props.handleMessengerHomeTogglePin}
              onToggleMute={props.handleMessengerHomeToggleMute}
              onMarkRead={props.handleMessengerHomeMarkRoomRead}
              onToggleArchive={props.handleMessengerHomeToggleRoomArchive}
              onLeaveRoom={props.handleMessengerHomeLeaveRoom}
              onOpenRoomActions={props.openRoomActions}
              chatInboxFilter={props.chatInboxFilter}
              chatKindFilter={props.chatKindFilter}
              onChatListChipChange={props.onChatListChipChange}
              openChatJoinedItems={props.openChatJoinedItems}
              onOpenGroupCreate={props.onOpenGroupCreateStable}
                onOpenNewConversation={props.onOpenNewConversationStable}
              entryOriginQuery={props.entryOriginQuery ?? null}
              pillarSummaries={props.pillarSummaries ?? null}
              chatListVisual={props.chatListVisual ?? "default"}
              bootstrapCalls={props.bootstrapCalls ?? []}
              callsHydrating={props.callsHydrating ?? false}
              onBootstrapCallsChange={props.onBootstrapCallsChange}
              showSectionTabs={props.showSectionTabs}
              onPrimarySectionChange={props.onPrimarySectionChange}
              archiveDetailExternal
                />
              }
            />
            )}
          </div>
        ) : null}

        {props.loading && canRenderList ? (
          <div className="pointer-events-none absolute inset-x-0 top-0 z-[2] flex justify-center px-2 pt-1">
            <div
              className="inline-flex items-center rounded-full border border-[color:var(--messenger-divider)] bg-[color:var(--messenger-surface)]/95 px-3 py-1.5 sam-text-xxs font-medium shadow-[var(--messenger-shadow-soft)] backdrop-blur-sm"
              style={{ color: "var(--messenger-text-secondary)" }}
              data-cm-home-refresh-overlay="true"
            >
              {t("cm_ui_updating_with_existing_list")}
            </div>
          </div>
        ) : null}

        {showCompactSkeleton ? (
          <CommunityMessengerHomePendingList
            variant={
              props.chatListVisual === "trade" ? "trade" : props.chatListVisual === "delivery" ? "delivery" : "avatar"
            }
            tabRows={pendingTabRows}
            friendSearchRow={props.pendingSectionTabs === true && props.mainSection === "friends"}
            splitPane={props.splitLayoutMode !== "list-only"}
            mainSection={props.mainSection}
            onPrimarySectionChange={props.onPrimarySectionChange}
          />
        ) : null}

      </div>

      {props.actionError ? (
        <div
          className="rounded-[var(--messenger-radius-md)] border border-[color:var(--messenger-divider)] bg-[color:var(--messenger-surface)] px-4 py-3 sam-text-body-secondary shadow-[var(--messenger-shadow-soft)]"
          style={{ color: "var(--messenger-text)" }}
        >
          {props.actionError}
        </div>
      ) : null}

      {!props.loading && props.authRequired ? (
        <section
          className="rounded-[var(--messenger-radius-md)] border border-[color:var(--messenger-divider)] bg-[color:var(--messenger-surface)] px-4 py-8 text-center shadow-[var(--messenger-shadow-soft)]"
          style={{ color: "var(--messenger-text)" }}
        >
          <p className="sam-text-body-lg font-semibold">{t("nav_messenger_login_required")}</p>
          <p className="mt-2 sam-text-body-secondary" style={{ color: "var(--messenger-text-secondary)" }}>
            {props.pageError ?? props.loginRequiredText}
          </p>
        </section>
      ) : null}

      {!props.loading && !listHold && !props.authRequired && !props.data ? (
        <section
          className="rounded-[var(--messenger-radius-md)] border border-[color:var(--messenger-divider)] bg-[color:var(--messenger-surface)] px-4 py-8 text-center shadow-[var(--messenger-shadow-soft)]"
          style={{ color: "var(--messenger-text)" }}
        >
          <p className="sam-text-body-lg font-semibold">{t("cm_ui_failed_to_load_messenger")}</p>
          <p className="mt-2 sam-text-body-secondary" style={{ color: "var(--messenger-text-secondary)" }}>
            {props.pageError ?? props.retryText}
          </p>
          <div className="mt-4 flex justify-center">
            <button
              type="button"
              onClick={props.onRetry}
              className="rounded-[var(--messenger-radius-md)] bg-[color:var(--messenger-primary)] px-4 py-3 sam-text-body font-semibold text-white active:opacity-90"
            >
              {t("cm_ui_reload")}
            </button>
          </div>
        </section>
      ) : null}
    </>
  );
  frozenTreeRef.current = tree;
  return tree;
}, communityMessengerHomeListPanePropsEqual);

CommunityMessengerHomeListPane.displayName = "CommunityMessengerHomeListPane";

/**
 * 목록 대기 — 하단 탭 뼈대(`BottomNavHubSkeleton` 채팅)와 **같은 목록 줄 부품**(정지 그림).
 * 예전에는 첫 불러오기(`listPlaceholder`)일 때 아무것도 그리지 않아 「뼈대 → 머리줄만 있는 빈 목록 → 목록」으로 깜박였다
 * (실기 12-04 22:39 PHT · 설계 `docs/audit/app-resume-hub-flicker-design-2026-12-04.md` 2-2 · Owner 「승인, 구현」).
 * `data-cm-home-skeleton` — 첫 그림 측정의 「뼈대 사라짐」(`skeleton_removed`)이 이 그림을 기준으로 잰다.
 * 거래·배달 목록(`square`)은 네모 사진 줄.
 */
function CommunityMessengerHomePendingList({
  variant,
  tabRows,
  friendSearchRow,
  splitPane,
  mainSection,
  onPrimarySectionChange,
}: {
  variant: "avatar" | "trade" | "delivery";
  tabRows: 0 | 1 | 2;
  friendSearchRow: boolean;
  splitPane: boolean;
  mainSection: MessengerMainSection;
  onPrimarySectionChange: (next: MessengerMainSection) => void;
}) {
  /**
   * 태블릿(768px 이상) 칸 나눔 화면은 실제 목록처럼 왼쪽 목록 칸 폭에만 — 하단 탭 뼈대와 같은 폭 (재감사 2026-12-04).
   * 머리·목록 줄은 하단 탭 뼈대와 같은 부품(`ChatHubListPanePending`). 대화·친구·통화 줄만 **실제 탭**(데이터 없이, 「대화」 배지 =
   * 하단 탭 배지 값)으로 그린다 — 같은 55px 묶음이라 뼈대의 회색 막대가 글자로 바뀌기만 한다(전체 감사 2026-12-05 T3·§9-3-11).
   * 이 단계는 화면 폭을 알고 있어(`useIsMessengerSplitViewport`) 줄 수를 실제 조건 그대로 정한다.
   */
  return (
    <div
      className={`min-h-[min(42vh,360px)] ${splitPane ? MESSENGER_SPLIT_LIST_PANE_BORDER_CLASS : ""}`}
      aria-busy="true"
      data-community-messenger-home-pending-blank="true"
      data-cm-home-skeleton="true"
    >
      <ChatHubListPanePending
        section={mainSection}
        sectionTabs={tabRows >= 1 ? "all" : "none"}
        pillarRow={tabRows === 2 ? "all" : "none"}
        friendSearch={friendSearchRow}
        variant={variant}
        sectionTabsNode={
          tabRows >= 1 ? (
            <MessengerHomeSectionTabs
              mainSection={mainSection}
              onPrimarySectionChange={onPrimarySectionChange}
              incomingFriendRequestCount={0}
            />
          ) : undefined
        }
      />
    </div>
  );
}
