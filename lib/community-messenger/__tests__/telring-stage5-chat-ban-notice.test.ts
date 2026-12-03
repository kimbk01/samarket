/**
 * telRING 최종 감사 5단계 — 앱 입력창 「채팅 이용 제한」 안내
 * (`docs/audit/telring-stage5-chat-ban-notice-design-2026-12-03.md`).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyChatRestrictedSendDenial,
  isViewerChatRestrictionActive,
  resolveMessengerRoomChatUnavailable,
} from "@/lib/community-messenger/room/messenger-room-chat-unavailable";
import {
  mergeCommunityMessengerForegroundBootstrapIntoSnapshot,
  roomBootstrapTimelineFingerprint,
} from "@/lib/community-messenger/room/merge-community-messenger-foreground-bootstrap";
import { mergeCommunityMessengerSilentDeltaIntoSnapshot } from "@/lib/community-messenger/room/merge-community-messenger-silent-delta";
import {
  CHAT_BAN_NOTICE_CACHE_TTL_MS,
  invalidateChatBanNoticeCache,
  loadActiveChatBanCached,
  resetChatBanNoticeCacheForTests,
} from "@/lib/community-messenger/chat-ban/chat-ban-core";
import { formatChatBanUntil } from "@/lib/community-messenger/chat-ban/chat-ban-period";
import { translate } from "@/lib/i18n/messages";
import type { CommunityMessengerRoomSnapshot } from "@/lib/community-messenger/types";

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const PEER = "peer-1";

function snap(over: {
  room?: Record<string, unknown>;
  directMessageDenied?: "blocked" | "rejected_by_peer" | null;
  tradeMessaging?: { canSendMessage: boolean; denyCode: string | null; denyMessage: string | null } | null;
  viewerChatRestriction?: { until: string | null } | null;
}) {
  return {
    room: { peerUserId: PEER, roomStatus: "active", isReadonly: false, deletedAt: null, contextMeta: null, ...over.room },
    members: [{ id: PEER }],
    directMessageDenied: over.directMessageDenied ?? null,
    tradeMessaging: over.tradeMessaging ?? null,
    viewerChatRestriction: over.viewerChatRestriction,
  } as never;
}
const resolve = (s: ReturnType<typeof snap>) => resolveMessengerRoomChatUnavailable({ snapshot: s, roomUnavailable: true });

describe("막힘 판정 — 서버 발송 검사 순서(차단 → 채팅 제한 → 거래 → 주문 종료)", () => {
  const until = "2026-12-10T07:00:00.000Z";
  it("제한 있음 → chat_restricted + 끝 시각", () => {
    expect(resolve(snap({ viewerChatRestriction: { until } }))).toMatchObject({
      code: "chat_restricted",
      restrictedUntil: until,
      isTrade: false,
      hideReason: false,
    });
    expect(resolve(snap({ viewerChatRestriction: { until: null } }))).toMatchObject({ code: "chat_restricted", restrictedUntil: null });
  });
  it("방 상태·차단·거절이 먼저", () => {
    expect(resolve(snap({ room: { isReadonly: true }, viewerChatRestriction: { until } }))?.code).toBe("room_readonly");
    expect(resolve(snap({ directMessageDenied: "rejected_by_peer", viewerChatRestriction: { until } }))?.code).toBe("rejected_by_peer");
    expect(resolve(snap({ directMessageDenied: "blocked", viewerChatRestriction: { until } }))?.code).toBe("blocked_target");
  });
  it("거래 막힘·주문 종료보다 먼저 (「상품 보기」 없음)", () => {
    expect(
      resolve(
        snap({
          viewerChatRestriction: { until },
          tradeMessaging: { canSendMessage: false, denyCode: "trade_seller_closed", denyMessage: "m" },
        })
      )
    ).toMatchObject({ code: "chat_restricted", isTrade: false });
    expect(
      resolve(snap({ viewerChatRestriction: { until }, room: { contextMeta: { kind: "delivery", orderStatus: "completed" } } }))?.code
    ).toBe("chat_restricted");
  });
  it("끝 시각이 지난 제한(기기 저장본 옛 값)은 없음", () => {
    expect(isViewerChatRestrictionActive({ until: "2026-12-10T07:00:00.000Z" }, Date.parse("2026-12-10T07:00:01Z"))).toBe(false);
    expect(isViewerChatRestrictionActive({ until: "2026-12-10T07:00:00.000Z" }, Date.parse("2026-12-10T06:59:59Z"))).toBe(true);
    expect(isViewerChatRestrictionActive({ until: null })).toBe(true);
    expect(isViewerChatRestrictionActive(null)).toBe(false);
    expect(resolve(snap({ viewerChatRestriction: { until: "2020-01-01T00:00:00.000Z" } }))?.code).toBeNull();
  });
  it("제한 null(서버 확인 — 없음)·undefined 는 다음 판정으로", () => {
    expect(resolve(snap({ viewerChatRestriction: null }))?.code).toBeNull();
    expect(resolve(snap({}))?.code).toBeNull();
  });
});

describe("입력창 막힘 권위 두 곳 + 첫 입력창(Pass1)", () => {
  it("composer-surface · phase2 presentation 모두 viewerChatRestriction 을 막힘으로 센다", () => {
    expect(read("lib/community-messenger/room/use-messenger-room-composer-surface.ts")).toContain(
      "isViewerChatRestrictionActive(snapshot.viewerChatRestriction)"
    );
    expect(read("lib/community-messenger/room/phase2/use-messenger-room-phase2-room-presentation.ts")).toContain(
      "isViewerChatRestrictionActive(snapshot?.viewerChatRestriction)"
    );
  });
  it("안내 줄 두 입력창이 같은 판정 함수를 쓴다", () => {
    expect(read("components/community-messenger/room/CommunityMessengerRoomPass1ComposerShell.tsx")).toContain(
      "resolveMessengerRoomChatUnavailable"
    );
    expect(read("components/community-messenger/room/phase2/CommunityMessengerRoomPhase2Composer.tsx")).toContain(
      "resolveMessengerRoomChatUnavailable"
    );
  });
});

describe("보내기 거절 → 즉시 전환 (추가 호출 0)", () => {
  it("제한 값 없으면 { until: null } 을 넣고, 있으면 그대로", () => {
    const a = { id: "x" } as { id: string; viewerChatRestriction?: { until: string | null } | null };
    expect(applyChatRestrictedSendDenial(a)).toEqual({ id: "x", viewerChatRestriction: { until: null } });
    const b = { id: "y", viewerChatRestriction: { until: "2999-12-10T07:00:00.000Z" } };
    expect(applyChatRestrictedSendDenial(b)).toBe(b);
    expect(applyChatRestrictedSendDenial(null)).toBeNull();
    const c = { id: "z", viewerChatRestriction: null };
    expect(applyChatRestrictedSendDenial(c)).toEqual({ id: "z", viewerChatRestriction: { until: null } });
  });
  it("모든 보내기 경로가 쓰는 오류 문구 함수에서 chat_restricted 일 때 스냅샷을 고친다", () => {
    const src = read("lib/community-messenger/room/phase2/use-messenger-room-phase2-controller.ts");
    expect(src).toMatch(/error === "chat_restricted"\) setSnapshot\(\(prev\) => applyChatRestrictedSendDenial\(prev\)\)/);
  });
  it("여러 장·여러 개 보내기(개별 안내 끔)도 입력창 전환", () => {
    const src = read("lib/community-messenger/room/phase2/use-messenger-room-phase2-controller.ts");
    expect(src).toMatch(/\} else if \(outcome\.error === "chat_restricted"\) \{[\s\S]{0,160}applyChatRestrictedSendDenial\(prev\)/);
  });
});

describe("방 정보 병합 — 해제·만료가 앱에 반영 (재감사 1~3번)", () => {
  function base(extra: Partial<CommunityMessengerRoomSnapshot>): CommunityMessengerRoomSnapshot {
    return {
      viewerUserId: "u1",
      myRole: "member",
      room: { id: "room-1", roomType: "direct", roomStatus: "active", isReadonly: false, unreadCount: 0 },
      members: [],
      messages: [],
      activeCall: null,
      ...extra,
    } as unknown as CommunityMessengerRoomSnapshot;
  }
  it("next 에 칸 없음 → prev 유지 · null → 해제 반영 · 값 → 갱신", () => {
    const prev = base({ viewerChatRestriction: { until: "2026-12-10T07:00:00.000Z" } });
    expect(mergeCommunityMessengerForegroundBootstrapIntoSnapshot(prev, base({})).viewerChatRestriction).toEqual({
      until: "2026-12-10T07:00:00.000Z",
    });
    expect(mergeCommunityMessengerForegroundBootstrapIntoSnapshot(prev, base({ viewerChatRestriction: null })).viewerChatRestriction).toBeNull();
    expect(
      mergeCommunityMessengerForegroundBootstrapIntoSnapshot(base({}), base({ viewerChatRestriction: { until: null } })).viewerChatRestriction
    ).toEqual({ until: null });
  });
  it("조용한 갱신 병합: null 이 오면 해제, 칸 없으면 유지", () => {
    const prev = base({ viewerChatRestriction: { until: null } });
    expect(mergeCommunityMessengerSilentDeltaIntoSnapshot(prev, base({ viewerChatRestriction: null })).viewerChatRestriction).toBeNull();
    expect(mergeCommunityMessengerSilentDeltaIntoSnapshot(prev, base({})).viewerChatRestriction).toEqual({ until: null });
  });
  it("대화 내용이 같아도 제한·해제가 바뀌면 비교 값이 다르다(「같음」으로 버리지 않음)", () => {
    expect(roomBootstrapTimelineFingerprint(base({ viewerChatRestriction: { until: null } }))).not.toBe(
      roomBootstrapTimelineFingerprint(base({ viewerChatRestriction: null }))
    );
    expect(roomBootstrapTimelineFingerprint(base({ viewerChatRestriction: null }))).toBe(roomBootstrapTimelineFingerprint(base({})));
  });
});

describe("서버 — 30초 캐시 조회 (안내용, 발송 검사는 캐시 없음)", () => {
  beforeEach(() => resetChatBanNoticeCacheForTests());

  function fakeSb(rows: Array<{ id: string; end_at: string | null }>) {
    const limit = vi.fn(async () => ({ data: rows, error: null }));
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "eq", "is", "or", "order"]) chain[m] = vi.fn(() => chain);
    chain.limit = limit;
    const from = vi.fn(() => chain);
    return { sb: { from } as never, from };
  }

  it("30초 안 같은 회원 2회 = DB 1회, 지나면 다시 조회", async () => {
    const { sb, from } = fakeSb([{ id: "s1", end_at: null }]);
    const t0 = 1_000_000;
    expect(await loadActiveChatBanCached(sb, "u1", t0)).toEqual({ id: "s1", end_at: null });
    expect(await loadActiveChatBanCached(sb, "u1", t0 + 1_000)).toEqual({ id: "s1", end_at: null });
    expect(from).toHaveBeenCalledTimes(1);
    await loadActiveChatBanCached(sb, "u1", t0 + CHAT_BAN_NOTICE_CACHE_TTL_MS + 1);
    expect(from).toHaveBeenCalledTimes(2);
  });
  it("없음도 캐시 · 관리자 걸기/해제 시 무효화", async () => {
    const { sb, from } = fakeSb([]);
    expect(await loadActiveChatBanCached(sb, "u2", 10)).toBeNull();
    expect(await loadActiveChatBanCached(sb, "u2", 20)).toBeNull();
    expect(from).toHaveBeenCalledTimes(1);
    invalidateChatBanNoticeCache("u2");
    await loadActiveChatBanCached(sb, "u2", 30);
    expect(from).toHaveBeenCalledTimes(2);
  });
  it("캐시 안에서 기간이 끝난 제한은 없음", async () => {
    const end = new Date(2_000_000).toISOString();
    const { sb } = fakeSb([{ id: "s2", end_at: end }]);
    expect(await loadActiveChatBanCached(sb, "u3", 1_990_000)).toEqual({ id: "s2", end_at: end });
    expect(await loadActiveChatBanCached(sb, "u3", 2_000_001)).toBeNull();
  });
  it("발송 검사는 캐시 없는 loadActiveChatBan 그대로", () => {
    const gate = read("lib/community-messenger/server/assert-messenger-room-send-allowed.ts");
    expect(gate).toContain("loadActiveChatBan(sb as SupabaseClient, userId)");
    expect(gate).not.toContain("loadActiveChatBanCached");
  });
  it("방 정보(첫 화면·전체 티어): 처음에 같이 시작·배달 주문 방은 null·항상 확정값", () => {
    const svc = read("lib/community-messenger/service.ts");
    const loader = svc.slice(svc.indexOf("async function loadCommunityMessengerRoomSnapshotUncached("));
    expect(loader).toContain("const viewerChatBanPromise = sb ? loadActiveChatBanCached(sb as any, userId) : Promise.resolve(null);");
    /** 첫 DB 병렬 조회(방·참여자·메시지)보다 먼저 시작 → 첫 화면 단계에도 지연 없이 실림 */
    expect(loader.indexOf("const viewerChatBanPromise")).toBeLessThan(loader.indexOf("await Promise.all(["));
    expect(loader).toContain('hasStoreOrderLink: summary.contextMeta?.kind === "delivery"');
    expect(loader).toMatch(/\n    viewerChatRestriction,\n  \};/);
    expect(svc).not.toContain("pChatBan");
  });
  it("조용한 갱신(silent_delta)은 조회하지 않는다 — 가장 자주 불리는 경로라 요청을 늘리지 않음(해제는 다시 열 때)", () => {
    const sd = read("lib/community-messenger/server/load-community-messenger-room-silent-delta.ts");
    expect(sd).not.toContain("loadActiveChatBan");
    expect(sd).not.toContain("viewerChatRestriction");
  });
  it("관리자 걸기·해제·신고 처리 제재가 같은 인스턴스 캐시를 지운다", () => {
    const ban = read("lib/admin-community-messenger/admin-chat-ban.ts");
    expect(ban.match(/invalidateChatBanNoticeCache\(/g)?.length).toBe(2);
    expect(read("lib/admin-community-messenger/admin-chat-moderation-cas.ts")).toContain(
      "if (settled.chat_ban_id && banTargetUserId) invalidateChatBanNoticeCache(banTargetUserId);"
    );
  });
});

describe("문구", () => {
  it("끝 시각 — 초 없이, 잘못된 값은 빈 문자열", () => {
    const iso = "2026-12-10T07:00:00.000Z";
    const ko = formatChatBanUntil(iso, "ko-KR");
    expect(ko).toContain("12월");
    expect(ko).not.toMatch(/:\d{2}:\d{2}/);
    expect(formatChatBanUntil(null, "ko-KR")).toBe("");
    expect(formatChatBanUntil("bad", "en-US")).toBe("");
  });
  it("날짜 문구 키 ko·en", () => {
    expect(translate("ko", "nav_messenger_chat_restricted_until", { date: "12월 10일 오후 3:00" })).toBe(
      "운영 정책에 따라 12월 10일 오후 3:00까지 채팅이 제한되었습니다. 이의신청은 고객센터에서 할 수 있습니다."
    );
    expect(translate("en", "nav_messenger_chat_restricted_until", { date: "Dec 10, 3:00 PM" })).toBe(
      "Your chat is restricted until Dec 10, 3:00 PM under our policy. You can appeal in Customer Support."
    );
  });
  it("안내 줄: chat_restricted + 날짜 있으면 날짜 문구, 없으면 기존 문구", () => {
    const bar = read("components/community-messenger/room/phase2/MessengerRoomChatUnavailableBar.tsx");
    expect(bar).toContain('t("nav_messenger_chat_restricted_until", { date: restrictedUntilText })');
    expect(bar).toContain('unavailable.code === "chat_restricted"');
  });
});

describe("메모리 캐시로 다시 연 방 — 대화 수가 같아도 시드의 제한·해제 반영 (재감사 2차)", () => {
  it("시드 값이 다르면 그 칸만 바꾸고, 같거나 칸이 없으면 이전 그대로", async () => {
    const { withSeedViewerChatRestriction } = await import("@/lib/community-messenger/room/messenger-room-chat-unavailable");
    const prev = { id: "p", viewerChatRestriction: { until: null } as { until: string | null } | null };
    expect(withSeedViewerChatRestriction(prev, { viewerChatRestriction: null })).toEqual({ id: "p", viewerChatRestriction: null });
    expect(withSeedViewerChatRestriction(prev, { viewerChatRestriction: { until: null } })).toBe(prev);
    expect(withSeedViewerChatRestriction(prev, {})).toBe(prev);
    const none = { id: "n", viewerChatRestriction: null as { until: string | null } | null };
    expect(withSeedViewerChatRestriction(none, { viewerChatRestriction: { until: "2999-01-01T00:00:00.000Z" } })).toEqual({
      id: "n",
      viewerChatRestriction: { until: "2999-01-01T00:00:00.000Z" },
    });
  });
  it("진입 시드 승격이 이전 스냅샷을 유지하는 두 갈래 모두 시드 제한 값을 반영", () => {
    const src = read("lib/community-messenger/room/use-messenger-room-client-phase1.ts");
    expect(src.match(/return withSeedViewerChatRestriction\(prev, seeded\);/g)?.length).toBe(2);
  });
});
