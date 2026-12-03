"use client";

import { isViewerChatRestrictionActive } from "@/lib/community-messenger/room/messenger-room-chat-unavailable";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { communityMessengerRoomIsGloballyUsable } from "@/lib/community-messenger/types";
import { useMessengerRoomClientPhase1ContextOptional } from "@/lib/community-messenger/room/messenger-room-client-phase1-context";
import type { MessengerRoomPhase2ComposerViewModel } from "@/components/community-messenger/room/phase2/messenger-room-phase2-composer-context";
import {
  getMessengerRoomComposerPhase2Bridge,
  subscribeMessengerRoomComposerPhase2BridgeReady,
} from "@/lib/community-messenger/room/messenger-room-composer-phase2-bridge";
import { recordRouteEntryMetric } from "@/lib/runtime/samarket-runtime-debug";
import { isTerminalStoreOrderStatus } from "@/lib/community-messenger/store-order-terminal-status";

const VOICE_IDLE: Pick<
  MessengerRoomPhase2ComposerViewModel,
  | "voiceRecording"
  | "voiceMicArming"
  | "voiceHandsFree"
  | "voiceRecordElapsedMs"
  | "voiceLivePreviewBars"
  | "voiceCancelHint"
  | "voiceLockHint"
  | "finalizeVoiceRecording"
  | "onVoiceMicPointerDown"
  | "onVoiceMicPointerMove"
  | "onVoiceMicPointerUp"
  | "onVoiceMicPointerCancel"
> = {
  voiceRecording: false,
  voiceMicArming: false,
  voiceHandsFree: false,
  voiceRecordElapsedMs: 0,
  voiceLivePreviewBars: [],
  voiceCancelHint: false,
  voiceLockHint: false,
  finalizeVoiceRecording: async () => {},
  onVoiceMicPointerDown: async () => {},
  onVoiceMicPointerMove: async () => {},
  onVoiceMicPointerUp: async () => {},
  onVoiceMicPointerCancel: async () => {},
};

function noteComposerSurfaceContractMetrics(): void {
  recordRouteEntryMetric("messenger_room_entry", "composer_waited_for_timeline", 0);
  recordRouteEntryMetric("messenger_room_entry", "composer_waited_for_virtualizer", 0);
  recordRouteEntryMetric("messenger_room_entry", "composer_waited_for_voice", 0);
  recordRouteEntryMetric("messenger_room_entry", "composer_surface_source_phase1", 1);
}

/**
 * Phase1 room seed만으로 composer surface VM — timeline/virtualizer/voice/controller 미대기.
 */
export function useMessengerRoomComposerSurface(): MessengerRoomPhase2ComposerViewModel | null {
  const phase1 = useMessengerRoomClientPhase1ContextOptional();
  if (!phase1) return null;
  const {
    snapshot,
    message,
    composerRestoreNonce,
    setMessage,
    busy,
    setActiveSheet,
    composerTextareaRef,
    setReplyToMessage,
  } = phase1;
  const pendingTextSendsRef = useRef<{ text: string; opts?: { fromComposer?: boolean } }[]>([]);
  const [, bumpBridge] = useState(0);

  useEffect(() => {
    noteComposerSurfaceContractMetrics();
    return subscribeMessengerRoomComposerPhase2BridgeReady(() => {
      bumpBridge((n) => n + 1);
    });
  }, []);

  const roomUnavailable = useMemo(() => {
    if (!snapshot) return true;
    const tradeSendBlocked = Boolean(
      snapshot.tradeMessaging && snapshot.tradeMessaging.canSendMessage === false
    );
    // CHAT-01: 완료/취소된 주문 채팅도 전송 불가(기존 authority 에 합산, 새 필드 없음).
    const storeOrderClosed = isTerminalStoreOrderStatus(snapshot.room.contextMeta?.orderStatus);
    return (
      !communityMessengerRoomIsGloballyUsable(snapshot.room) ||
      tradeSendBlocked ||
      storeOrderClosed ||
      /** §14-5: 1:1 차단·거절 */
      Boolean(snapshot.directMessageDenied) ||
      /** telRING 5단계: 채팅 이용 제한 */
      isViewerChatRestrictionActive(snapshot.viewerChatRestriction)
    );
  }, [snapshot]);

  const flushPendingSends = useCallback(
    (send: (text?: string, opts?: { fromComposer?: boolean }) => Promise<boolean>) => {
      const queued = pendingTextSendsRef.current.splice(0);
      for (const { text, opts } of queued) {
        void send(text, opts);
      }
    },
    []
  );

  const sendMessage = useCallback(
    async (textOverride?: string, opts?: { fromComposer?: boolean }): Promise<boolean> => {
      const bridge = getMessengerRoomComposerPhase2Bridge();
      const raw = (textOverride ?? message).trim();
      if (!raw || !snapshot) return false;
      if (bridge) {
        return bridge.sendMessage(textOverride, opts);
      }
      setMessage("");
      setReplyToMessage(null);
      pendingTextSendsRef.current.push({ text: raw, opts });
      return true;
    },
    [message, setMessage, setReplyToMessage, snapshot]
  );

  useEffect(() => {
    const bridge = getMessengerRoomComposerPhase2Bridge();
    if (!bridge) return;
    flushPendingSends(bridge.sendMessage);
  }, [flushPendingSends, busy, snapshot?.room.id]);

  if (!snapshot) return null;

  const bridge = getMessengerRoomComposerPhase2Bridge();
  const voice = bridge
    ? {
        voiceRecording: bridge.voiceRecording,
        voiceMicArming: bridge.voiceMicArming,
        voiceHandsFree: bridge.voiceHandsFree,
        voiceRecordElapsedMs: bridge.voiceRecordElapsedMs,
        voiceLivePreviewBars: bridge.voiceLivePreviewBars,
        voiceCancelHint: bridge.voiceCancelHint,
        voiceLockHint: bridge.voiceLockHint,
        finalizeVoiceRecording: bridge.finalizeVoiceRecording,
        onVoiceMicPointerDown: bridge.onVoiceMicPointerDown,
        onVoiceMicPointerMove: bridge.onVoiceMicPointerMove,
        onVoiceMicPointerUp: bridge.onVoiceMicPointerUp,
        onVoiceMicPointerCancel: bridge.onVoiceMicPointerCancel,
      }
    : VOICE_IDLE;

  return {
    snapshot,
    message,
    composerRestoreNonce,
    roomUnavailable,
    busy,
    sendMessage,
    setActiveSheet: bridge?.setActiveSheet ?? setActiveSheet,
    composerTextareaRef,
    ...voice,
  };
}
