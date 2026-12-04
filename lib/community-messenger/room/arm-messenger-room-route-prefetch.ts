"use client";

import type { AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { enqueueRoomPrefetch } from "@/lib/community-messenger/room-prefetch-queue";
import { prefetchCommunityMessengerRoomSnapshot } from "@/lib/community-messenger/room-snapshot-cache";
import { primeMessengerRoomEntrySnapshot } from "@/lib/community-messenger/stores/messenger-realtime-store";
import type { CommunityMessengerRoomSummary } from "@/lib/community-messenger/types";
import {
  noteMessengerRoomRoutePrefetchArmed,
  noteR2M10RoomPageChunkLoaded,
} from "@/lib/community-messenger/room/cm-room-r2-m10-route-transition";
import {
  mapArmPrefetchSourceToChunkWarm,
  warmCommunityMessengerRoomRouteChunks,
} from "@/lib/community-messenger/room/cm-room-route-chunk-warm";
import {
  noteR2M11DChunkImportDone,
  noteR2M11DRoomPrefetchStart,
  noteR2M11DRouterPrefetchCalled,
  type R2M11DPrefetchSource,
} from "@/lib/community-messenger/room/cm-room-r2-m11d-prefetch-flight";

export type ArmMessengerRoomRoutePrefetchArgs = {
  roomId: string;
  href: string;
  router: Pick<AppRouterInstance, "prefetch">;
  source: R2M11DPrefetchSource;
  priorityScore?: number;
  viewerUserId?: string | null;
  roomForPrime?: CommunityMessengerRoomSummary | null;
  /** A2: 목록 행의 마지막 메시지 시각 — 받아 둔 방 데이터가 이 이후 것이면 다시 받지 않는다 */
  listLastMessageAt?: string | null;
};

/**
 * BN13-room-rsc — room route RSC + client chunk + snapshot prefetch (pointerdown·IO·hover 공용).
 * IO(`intersection`)는 줄 서기 + 코드 조각 데우기까지만 — 아래 주석.
 */
export function armMessengerRoomRoutePrefetch(args: ArmMessengerRoomRoutePrefetchArgs): void {
  const id = String(args.roomId ?? "").trim();
  const href = String(args.href ?? "").trim();
  if (!id || !href) return;

  noteR2M11DRoomPrefetchStart(id, href, args.source);
  if (args.source === "pointerdown" || args.source === "intersection" || args.source === "pointerenter") {
    warmCommunityMessengerRoomRouteChunks(mapArmPrefetchSourceToChunkWarm(args.source));
  }

  if (args.source === "pointerdown") {
    if (args.roomForPrime) {
      primeMessengerRoomEntrySnapshot({ viewerUserId: args.viewerUserId, room: args.roomForPrime });
    }
  }

  const listLastMessageAt = args.listLastMessageAt ?? args.roomForPrime?.lastMessageAt ?? null;
  enqueueRoomPrefetch(id, args.priorityScore ?? 0, listLastMessageAt);
  /**
   * 화면에 들어온 줄(`intersection`)은 줄 서기(동시 2개·쉬는 시간)에만 넣는다 — 바로 받기·방 화면 미리받기를 하지 않는다.
   * 예전: 보이는 줄마다 줄 서기와 별도로 바로 받아 동시 2개 상한이 지켜지지 않았고, 목록을 열 때마다 방 약 24개를 5초 안에 받았다
   * (운영 기록 12-04 22:39·23:07 PHT · 설계 `docs/audit/app-resume-hub-flicker-design-2026-12-04.md` 2-5 · Owner 「승인, 구현」).
   * 손가락이 닿은 방(누름·올림)은 사용자가 고른 방이라 지금처럼 바로 받는다.
   */
  if (args.source === "intersection") return;
  void prefetchCommunityMessengerRoomSnapshot(id, { listLastMessageAt });
  noteMessengerRoomRoutePrefetchArmed(href);
  void args.router.prefetch?.(href);
  noteR2M11DRouterPrefetchCalled(id, href);
  void import("@/components/community-messenger/CommunityMessengerRoomClient").then(() => {
    noteR2M10RoomPageChunkLoaded();
    noteR2M11DChunkImportDone(id);
  });
}
