"use client";

import { isViewerChatRestrictionActive } from "@/lib/community-messenger/room/messenger-room-chat-unavailable";
import { useEffect, useMemo } from "react";
import { revalidateMoimRoomOwner, useMoimRoomOwnerState } from "@/lib/moim/use-moim-room-owner";
import { resolveMoimRoomSurface } from "@/lib/moim/moim-room-surface-policy";
import { getCommunityMessengerPermissionGuide } from "@/lib/community-messenger/call-permission";
import { resolveGroupRoomCapabilities } from "@/lib/community-messenger/group/group-room-permissions";
import {
  parseCommunityMessengerRoomContextMeta,
  resolveCommunityMessengerDeliveryContextMeta,
} from "@/lib/community-messenger/room-context-meta";
import { generalFriendDirectRoomGate } from "@/lib/community-messenger/messenger-room-domain";
import { resolveMessengerRoomPhase2DomainChrome } from "@/components/community-messenger/room/phase2/resolve-messenger-room-phase2-domain-chrome";
import {
  communityMessengerCallSessionIsActiveConnected,
  communityMessengerCallStubStatusIsTerminal,
  communityMessengerRoomIsGloballyUsable,
  type CommunityMessengerMessage,
  type CommunityMessengerRoomSnapshot,
} from "@/lib/community-messenger/types";
import { isTerminalStoreOrderStatus } from "@/lib/community-messenger/store-order-terminal-status";
import type { CommunityMessengerGroupCallHandle } from "@/lib/community-messenger/use-community-messenger-group-call";
import { getLatestCallStubForSession } from "@/components/community-messenger/room/community-messenger-room-helpers";
import type { MessageKey } from "@/lib/i18n/messages";
import type { CommunityMessengerRoomContextMetaV1 } from "@/lib/community-messenger/types";
import { getAppSettings } from "@/lib/app-settings";
import { formatPrice } from "@/lib/utils/format";
import { useTradeRoomListingUnavailable } from "@/lib/community-messenger/room/phase2/use-trade-room-listing-unavailable";
import {
  formatTradeMarketplacePeerProductTitle,
  resolveTradeWindowCounterpartyRole,
} from "@/lib/community-messenger/room/phase2/marketplace-room-chrome";
/** `summary`·`contextMeta` 가 거래/배달 v1 기계 메타만 담는지 — 친구 1:1 DM legacy 잔재 포함. */
export function roomSummaryIsTradeOrDeliveryContextMetaOnly(input: {
  summary?: string | null;
  contextMeta?: CommunityMessengerRoomContextMetaV1 | null;
}): boolean {
  const raw = input.summary?.trim();
  const k = input.contextMeta?.kind;
  if (k === "trade" || k === "delivery") return true;
  if (!raw) return false;
  return parseCommunityMessengerRoomContextMeta(raw) != null;
}

export type MessengerRoomPhase2RoomPresentationArgs = {
  snapshot: CommunityMessengerRoomSnapshot | null;
  roomId: string;
  roomMessages: Array<CommunityMessengerMessage & { pending?: boolean }>;
  t: (key: MessageKey, vars?: Record<string, string | number>) => string;
  callPanel: CommunityMessengerGroupCallHandle["panel"];
};

/**
 * Phase2 컨트롤러에서 분리한 방 헤더·권한·통화 배너 힌트 등 순수 파생 상태(부수효과 없음).
 */
export function useMessengerRoomPhase2RoomPresentation({
  snapshot,
  roomId,
  roomMessages,
  t,
  callPanel,
}: MessengerRoomPhase2RoomPresentationArgs) {
  const isGeneralFriendDirect = Boolean(
    snapshot?.room && generalFriendDirectRoomGate(snapshot.room, snapshot.viewerUserId)
  );
  const tradeSendBlocked =
    !isGeneralFriendDirect &&
    Boolean(snapshot?.tradeMessaging && snapshot.tradeMessaging.canSendMessage === false);
  const roomGloballyBlocked = snapshot ? !communityMessengerRoomIsGloballyUsable(snapshot.room) : true;
  // CHAT-01: 완료/취소된 주문 채팅은 입력·첨부·음성 비활성화(기존 roomUnavailable 권위에 합산).
  // 배너 문구는 컴포저 컴포넌트가 동일 authority 로 inline 계산한다(새 VM 필드 없음).
  const roomUnavailable =
    roomGloballyBlocked ||
    tradeSendBlocked ||
    isTerminalStoreOrderStatus(snapshot?.room.contextMeta?.orderStatus) ||
    /** §14-5: 1:1 차단·거절 — 발송 게이트와 같은 판정(서버 snapshot) */
    Boolean(snapshot?.directMessageDenied) ||
    /** telRING 5단계: 채팅 이용 제한 — 발송 게이트와 같은 판정(서버 snapshot) */
    isViewerChatRestrictionActive(snapshot?.viewerChatRestriction);
  const isGroupRoom = snapshot ? snapshot.room.roomType !== "direct" : false;
  /** `summary` 컬럼에 거래/배달 v1 JSON만 들어간 경우 — 공지·소개에 원문 JSON 을 노출하지 않음 */
  const roomSummaryHoldsOnlyTradeOrDeliveryMeta = useMemo(
    () =>
      roomSummaryIsTradeOrDeliveryContextMetaOnly({
        summary: snapshot?.room.summary,
        contextMeta: snapshot?.room.contextMeta,
      }),
    [snapshot?.room.summary, snapshot?.room.contextMeta]
  );
  const tradeProductChatIdForDock = useMemo(() => {
    if (isGeneralFriendDirect) return "";
    const m = snapshot?.room.contextMeta;
    if (!m || m.kind !== "trade") return "";
    return typeof m.productChatId === "string" ? m.productChatId.trim() : "";
  }, [isGeneralFriendDirect, snapshot?.room.contextMeta]);
  const showMessengerTradeProcessDock = !isGroupRoom && tradeProductChatIdForDock.length > 0;
  const deliveryContextMeta = useMemo(
    () =>
      isGeneralFriendDirect || !snapshot?.room
        ? null
        : resolveCommunityMessengerDeliveryContextMeta(snapshot.room),
    [isGeneralFriendDirect, snapshot?.room.contextMeta, snapshot?.room.messengerDirectKey, snapshot?.room.summary]
  );
  const storeOrderIdForDock = useMemo(() => {
    const id = deliveryContextMeta?.storeOrderId;
    return typeof id === "string" ? id.trim() : "";
  }, [deliveryContextMeta?.storeOrderId]);
  const storeIdForDock = useMemo(() => {
    const id = deliveryContextMeta?.storeId;
    return typeof id === "string" ? id.trim() : "";
  }, [deliveryContextMeta?.storeId]);
  const showMessengerStoreOrderDock = !isGroupRoom && storeOrderIdForDock.length > 0;
  const permissionGuide = callPanel ? getCommunityMessengerPermissionGuide(callPanel.kind) : null;
  const isPrivateGroupRoom = snapshot?.room.roomType === "private_group";
  const isOpenGroupRoom = snapshot?.room.roomType === "open_group";
  const isOwner = snapshot?.myRole === "owner";
  /** 모임 소유 방 (docs/dibay-messenger-domain-group-hard-lock.md 「MOIM-owned GROUP rooms」) — 멤버십·방 설정은 모임에서 */
  const { owner: moimRoomOwner, status: moimRoomOwnerStatus } = useMoimRoomOwnerState(isPrivateGroupRoom ? roomId : null);
  /**
   * 모임 방 표면 규칙 하나 (모임 R5 A §1 · `lib/moim/moim-room-surface-policy.ts`).
   * 판정 중·실패인 비공개 그룹방도 모임 방처럼 메신저 운영·나가기·초대 메뉴를 숨긴다(Owner 결정 1 — R4 #14 의 「실패 = 보임」을 바꿈).
   * `isMoimRoom` 은 `moimSurface.state !== "not_moim"` (기존 호출처 호환).
   */
  const moimSurface = useMemo(
    () =>
      resolveMoimRoomSurface({
        roomType: snapshot?.room.roomType,
        owner: moimRoomOwner,
        ownerStatus: moimRoomOwnerStatus,
        viewerUserId: snapshot?.viewerUserId,
      }),
    [moimRoomOwner, moimRoomOwnerStatus, snapshot?.room.roomType, snapshot?.viewerUserId]
  );
  const isMoimRoom = moimSurface.state !== "not_moim";
  const messengerManagement = moimSurface.messengerManagement;
  /** 방을 열 때 — 마지막 판정이 60초보다 오래됐으면 그 방 1개만 다시 묻는다(예전 값은 그대로 보임 · 모임 R5 A13) */
  useEffect(() => {
    if (isPrivateGroupRoom) revalidateMoimRoomOwner(roomId);
  }, [isPrivateGroupRoom, roomId]);
  const domainChromePresentation = useMemo(() => {
    if (!snapshot?.room) return null;
    const tradeProductTitle =
      snapshot.tradeChatRoomDetail?.product?.title?.trim() ||
      (snapshot.room.contextMeta?.kind === "trade" ? snapshot.room.contextMeta.headline?.trim() : "") ||
      null;
    return resolveMessengerRoomPhase2DomainChrome({
      room: snapshot.room,
      viewerUserId: snapshot.viewerUserId,
      myRole: snapshot.myRole,
      tradeProductTitle,
      storeOrderId: storeOrderIdForDock || null,
      orderStatusLabel: null,
      t,
    });
  }, [
    snapshot?.room,
    snapshot?.viewerUserId,
    snapshot?.myRole,
    snapshot?.tradeChatRoomDetail?.product?.title,
    storeOrderIdForDock,
    t,
  ]);
  /** 2차 실기 D1 (설계 G1): 글이 숨김·삭제면 방 머리·첫 안내 카드도 「볼 수 없는 글이에요」 — 판정 1곳 */
  const tradeRoomMeta = snapshot?.room.contextMeta?.kind === "trade" ? snapshot.room.contextMeta : null;
  const tradeListingUnavailable = useTradeRoomListingUnavailable({
    productChatId: tradeRoomMeta?.productChatId,
    postId: snapshot?.tradeChatRoomDetail?.product?.id ?? tradeRoomMeta?.postId,
    viewerUserId: snapshot?.viewerUserId,
    summaryItemStateLabel: tradeRoomMeta?.itemStateLabel,
  });
  const tradeListingHeader = useMemo(() => {
    if (!snapshot?.room || domainChromePresentation?.chrome.profileKind !== "listing") return null;
    const product = snapshot.tradeChatRoomDetail?.product;
    const title =
      domainChromePresentation.headerPrimaryText?.trim() ||
      product?.title?.trim() ||
      t("nav_trade_product_fallback");
    const fromDetail = product?.thumbnail?.trim() || "";
    const fromMeta =
      snapshot.room.contextMeta?.kind === "trade"
        ? snapshot.room.contextMeta.thumbnailUrl?.trim() || ""
        : "";
    const imageUrl = fromDetail || fromMeta || null;
    const peerLabel =
      domainChromePresentation.headerSecondaryText?.trim() ||
      snapshot.room.title?.trim() ||
      null;
    /**
     * instant·silent 스냅샷에는 `tradeChatRoomDetail` 이 없어 null 일 수 있다(CTA-06) —
     * 그때는 타임라인이 거래방 상세(`useTradeCounterpartyRole`)로 확정한다. summary `roleLabel` 은
     * 방 생성자 기준 원본이라 조회자 역할로 쓰면 안 된다.
     */
    const counterpartyRole = resolveTradeWindowCounterpartyRole({
      viewerUserId: snapshot.viewerUserId,
      sellerUserId: snapshot.tradeChatRoomDetail?.sellerId,
      buyerUserId: snapshot.tradeChatRoomDetail?.buyerId,
    });
    const postId =
      product?.id?.trim() ||
      (snapshot.room.contextMeta?.kind === "trade" ? snapshot.room.contextMeta.postId?.trim() : "") ||
      "";
    const detailHref = postId ? `/post/${postId}` : null;
    const currency = product?.currency || getAppSettings().defaultCurrency || "PHP";
    const priceRaw = product?.price;
    const priceLabel =
      typeof priceRaw === "number" && Number.isFinite(priceRaw) ? formatPrice(priceRaw, currency) : null;
    if (tradeListingUnavailable) {
      /** 볼 수 없는 글 — 제목·사진·가격 대신 「볼 수 없는 글이에요」 · 머리를 눌러도 글 창을 열지 않는다(postId 없음) */
      const unavailableTitle = t("trade_unavailable_title");
      return {
        title: unavailableTitle,
        imageUrl: null,
        peerLabel,
        headerTitle: formatTradeMarketplacePeerProductTitle(peerLabel, unavailableTitle),
        postId: null,
        counterpartyRole,
        priceLabel: null,
        detailHref: null,
        unavailable: true,
      };
    }
    return {
      title,
      imageUrl,
      peerLabel,
      /** UI — Marketplace-style `{peer} · {product}` (Factory primary/secondary unchanged). */
      headerTitle: formatTradeMarketplacePeerProductTitle(peerLabel, title),
      postId: postId || null,
      counterpartyRole,
      priceLabel,
      detailHref,
      unavailable: false,
    };
  }, [
    domainChromePresentation?.chrome.profileKind,
    domainChromePresentation?.headerPrimaryText,
    domainChromePresentation?.headerSecondaryText,
    snapshot?.room,
    snapshot?.viewerUserId,
    snapshot?.tradeChatRoomDetail?.sellerId,
    snapshot?.tradeChatRoomDetail?.buyerId,
    snapshot?.tradeChatRoomDetail?.product,
    t,
    tradeListingUnavailable,
  ]);

  /** 모임 방 = 「모임 채팅방」/「일정 채팅방」 · 판정 중 = 빈칸(종류 칸 생략) (모임 R5 A6) */
  const roomTypeLabel = moimSurface.roomTypeLabelKey
    ? t(moimSurface.roomTypeLabelKey)
    : moimSurface.hideRoomType
      ? ""
      : (domainChromePresentation?.roomTypeLabel ??
        (isOpenGroupRoom
          ? t("nav_messenger_open_group")
          : isPrivateGroupRoom
            ? t("nav_messenger_private_group")
            : t("nav_messenger_direct_room")));
  const showTimelineMemberCountSuffix = domainChromePresentation?.showTimelineMemberCountSuffix ?? false;
  const timelineMemberCount = domainChromePresentation?.timelineMemberCount ?? 0;
  const roomSubtitle = isGroupRoom
    ? typeof snapshot?.room.onlineCount === "number"
      ? t("cm_ui_group_members_online_line", {
          memberCount: snapshot?.room.memberCount ?? 0,
          onlineCount: snapshot.room.onlineCount,
        })
      : snapshot?.room.description ||
        t("nav_messenger_group_room_subtitle", { count: snapshot?.room.memberCount ?? 0 })
    : snapshot?.room.description || t("nav_messenger_friend_room_subtitle");
  const roomJoinLabel = isOpenGroupRoom
    ? snapshot?.room.joinPolicy === "password"
      ? t("nav_messenger_join_password")
      : t("nav_messenger_join_free")
    : null;
  const roomIdentityLabel = isOpenGroupRoom
    ? snapshot?.room.identityPolicy === "alias_allowed"
      ? t("nav_messenger_identity_alias")
      : t("nav_messenger_identity_real")
    : null;
  /** 비공개·오픈그룹(모임) 모두 `notice_text` 기준. 오픈그룹 소개는 `summary`·설정 화면에서 다룸. */
  const roomNotice =
    snapshot?.room.roomType === "private_group" || snapshot?.room.roomType === "open_group"
      ? snapshot?.room.noticeText?.trim() ?? ""
      : roomSummaryHoldsOnlyTradeOrDeliveryMeta
        ? ""
        : snapshot?.room.summary?.trim() ?? "";
  const groupCaps =
    snapshot && (isPrivateGroupRoom || isOpenGroupRoom)
      ? resolveGroupRoomCapabilities({
          viewerUserId: snapshot.viewerUserId,
          viewerRole: (snapshot.myRole === "owner" || snapshot.myRole === "admin"
            ? snapshot.myRole
            : "member") as "owner" | "admin" | "member",
          room: {
            owner_user_id: snapshot.room.ownerUserId ?? null,
            allow_member_invite: snapshot.room.allowMemberInvite ?? true,
            allow_admin_invite: snapshot.room.allowAdminInvite ?? true,
            allow_admin_kick: snapshot.room.allowAdminKick ?? true,
            allow_admin_edit_notice: snapshot.room.allowAdminEditNotice ?? true,
          },
        })
      : null;
  const canInviteMembers = Boolean(isPrivateGroupRoom && messengerManagement && groupCaps?.canInviteMembers);
  /** 모임 방 = 모임 역할(모임장·부모임장·운영진·멤버) · 판정 중 = 빈칸(칸 생략) (모임 R5 A2·A3) */
  const myRoleLabel = !snapshot
    ? ""
    : moimSurface.viewerRoleKey
      ? t(moimSurface.viewerRoleKey)
      : moimSurface.hideViewerRole
        ? ""
        : isOwner
          ? t("nav_messenger_owner_label")
          : t("nav_messenger_my_role_label", { role: snapshot.myRole });
  const privateGroupNotice = snapshot?.room.noticeText?.trim() ?? "";
  /** 모임 방 공지는 모임 게시판 공지 하나 — 메신저 방 공지 편집 없음 (모임 4번 묶음 D1) */
  const canEditGroupNotice = Boolean(
    (isPrivateGroupRoom || isOpenGroupRoom) && messengerManagement && groupCaps?.canEditNotice
  );
  const canEditPrivateGroupMeta = Boolean(isPrivateGroupRoom && messengerManagement && groupCaps?.canEditGroupInfo);
  /** 메시지 고정은 모임 방에서도 그대로 (방 설정이 아님) */
  const canPinGroupMessage = Boolean(isPrivateGroupRoom && groupCaps?.canEditGroupInfo);
  const canManageGroupPermissions = Boolean(isPrivateGroupRoom && messengerManagement && groupCaps?.canUpdatePermissions);
  const canManageMemberRoles = Boolean(
    isPrivateGroupRoom && messengerManagement && (groupCaps?.canPromoteMember || groupCaps?.canDemoteAdmin)
  );
  const canKickGroupMembers = Boolean(isPrivateGroupRoom && messengerManagement && groupCaps?.canKickMembers);
  const canStartGroupCall = Boolean(
    isGroupRoom &&
      snapshot &&
      communityMessengerRoomIsGloballyUsable(snapshot.room) &&
      (snapshot.myRole === "owner" || snapshot.myRole === "admin" || snapshot.room.allowMemberCall)
  );
  const canUploadAttachments = Boolean(
    !isPrivateGroupRoom ||
      !snapshot ||
      snapshot.myRole === "owner" ||
      snapshot.myRole === "admin" ||
      snapshot.room.allowMemberUpload
  );
  const activeGroupCall = isGroupRoom && snapshot?.activeCall?.sessionMode === "group" ? snapshot.activeCall : null;
  const groupCallStatusLabel = activeGroupCall
    ? activeGroupCall.status === "active"
      ? t("reaudit_call_group_status_active")
      : activeGroupCall.status === "ringing"
        ? t("reaudit_call_group_status_ringing")
        : t("reaudit_call_group_status_waiting")
    : canStartGroupCall
      ? t("reaudit_call_group_status_can_start")
      : isGroupRoom
        ? t("reaudit_call_group_status_not_allowed")
        : "";
  const privateGroupPermissionRows = useMemo(() => {
    if (!snapshot) return [];
    const row = (labelKey: MessageKey, allowed: boolean) => ({
      label: t(labelKey),
      value: t(allowed ? "cm_ui_allowed" : "cm_ui_group_perm_restricted"),
      allowed,
    });
    return [
      row("cm_ui_group_perm_member_invite", Boolean(snapshot.room.allowMemberInvite)),
      row("cm_ui_group_perm_admin_invite", Boolean(snapshot.room.allowAdminInvite)),
      row("cm_ui_group_perm_admin_kick", Boolean(snapshot.room.allowAdminKick)),
      row("cm_ui_group_perm_admin_edit_notice", Boolean(snapshot.room.allowAdminEditNotice)),
      row("cm_ui_group_perm_member_upload", Boolean(snapshot.room.allowMemberUpload)),
      row("cm_ui_group_perm_member_call", Boolean(snapshot.room.allowMemberCall)),
    ];
  }, [snapshot, t]);
  const allowedPrivateGroupPermissionCount = useMemo(
    () => privateGroupPermissionRows.filter((row) => row.allowed).length,
    [privateGroupPermissionRows]
  );
  const privateGroupNoticeStatusLabel = privateGroupNotice ? t("cm_ui_group_notice_registered") : t("common_none");

  /** 미니화 힌트(sessionStorage)에 의존하지 않음 — `active`(연결됨)일 때만 배너(벨 울리는 ringing 제외).
   *  채팅 call_stub 이 이미 종료로 갱신됐는데 세션 행이 잠깐 active 로 남는 경우 배너를 숨긴다. */
  const returnToCallSessionId = useMemo(() => {
    const ac = snapshot?.activeCall;
    if (
      ac &&
      ac.sessionMode === "direct" &&
      ac.roomId === roomId &&
      communityMessengerCallSessionIsActiveConnected(ac.status)
    ) {
      const latestStub = getLatestCallStubForSession(roomMessages, ac.id);
      if (latestStub && communityMessengerCallStubStatusIsTerminal(latestStub.callStatus)) {
        return null;
      }
      return ac.id;
    }
    return null;
  }, [roomId, snapshot?.activeCall, roomMessages]);

  const roomHeaderStatus = useMemo(() => {
    if (!snapshot) return "";
    if (isGroupRoom) {
      // Members · Online; typing wins in Header statusLine
      return (
        roomSubtitle ||
        (typeof snapshot.room.onlineCount === "number"
          ? t("cm_ui_group_members_online_line", {
              memberCount: snapshot.room.memberCount,
              onlineCount: snapshot.room.onlineCount,
            })
          : `${snapshot.room.memberCount}`)
      );
    }
    const chromeSecondary = domainChromePresentation?.headerSecondaryText?.trim();
    if (chromeSecondary) return chromeSecondary;
    return (
      [roomTypeLabel, roomSubtitle || t("cm_ui_no_recent_activity")].filter(Boolean).join(" · ") || ""
    );
  }, [domainChromePresentation?.headerSecondaryText, snapshot, roomTypeLabel, roomSubtitle, isGroupRoom, t]);

  return {
    roomUnavailable,
    tradeSendBlocked,
    isGroupRoom,
    roomSummaryHoldsOnlyTradeOrDeliveryMeta,
    tradeProductChatIdForDock,
    showMessengerTradeProcessDock,
    storeOrderIdForDock,
    storeIdForDock,
    showMessengerStoreOrderDock,
    permissionGuide,
    isPrivateGroupRoom,
    isOpenGroupRoom,
    isOwner,
    isMoimRoom,
    moimRoomOwner,
    moimSurface,
    roomTypeLabel,
    roomSubtitle,
    roomJoinLabel,
    roomIdentityLabel,
    roomNotice,
    canInviteMembers,
    myRoleLabel,
    privateGroupNotice,
    canEditGroupNotice,
    canEditPrivateGroupMeta,
    canPinGroupMessage,
    canManageGroupPermissions,
    canManageMemberRoles,
    canKickGroupMembers,
    canStartGroupCall,
    canUploadAttachments,
    activeGroupCall,
    groupCallStatusLabel,
    privateGroupPermissionRows,
    allowedPrivateGroupPermissionCount,
    privateGroupNoticeStatusLabel,
    returnToCallSessionId,
    roomHeaderStatus,
    showTimelineMemberCountSuffix,
    timelineMemberCount,
    tradeListingHeader,
  };
}
