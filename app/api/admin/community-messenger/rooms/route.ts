import { NextRequest, NextResponse } from "next/server";
import { requireAnyAdminPermission, requireChatAdmin, requireTradeChatAdmin } from "@/lib/admin/chat-admin/chat-admin-guards";
import { chatRoomAdminPermissionKeys } from "@/lib/admin/chat-admin/chat-content-access-policy";
import { listAdminChatRoomsPaged } from "@/lib/admin-community-messenger/list-admin-rooms-paged";
import {
  clampAdminChatListLimit,
  parseAdminChatRoomListQuery,
} from "@/lib/admin/chat-admin/admin-chat-list-url-state";
import { normalizeAdminListPageSize } from "@/lib/admin/list-query/admin-list-query";
import { parseAdminListPage } from "@/lib/admin/pagination/parse-admin-list-page";
import { serviceErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/community-messenger/rooms
 * - Paged (C-11): `?type=all|general_direct|group|trade|store_order&status=&q=&user_id=&reported=1&cursor=&limit=`
 *   → `{ ok, rooms, nextCursor }` (keyset, server search incl. participant `user_id`).
 * - 쪽 번호 (R7 목록 표준): `offset` 이 있으면 `limit`(20/50/100, 그 외 20)·`offset` → `{ ok, rooms, total, limit, offset }`.
 *   `offset` 이 없는 기존 호출자(연결 채팅방 카드 등)는 keyset 응답 그대로.
 * - 옛 `?domain=general_direct|group|store_order`(사적 방 200개 마지막 메시지를 감사 없이 돌려주던 경로)는 삭제 — 400
 *   (어드민 감사 9단계 L1 · 부르는 화면 0곳).
 * Thin list — no message preload. Detail: /admin/chats/messenger/[id]
 */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  if (sp.has("type")) {
    const query = parseAdminChatRoomListQuery(sp);
    // 설계 §2-2: 거래 목록은 `products`, 배달 주문 목록은 `business` 도 허용 (전체·일반·그룹은 `chats`).
    const admin =
      query.type === "trade"
        ? await requireTradeChatAdmin() // 거래 Admin O-2: 활성 관리자 전원
        : query.type === "store_order"
          ? await requireAnyAdminPermission(chatRoomAdminPermissionKeys(query.type))
          : await requireChatAdmin();
    if (!admin.ok) return admin.response;
    try {
      if (sp.has("offset")) {
        const limit = normalizeAdminListPageSize(sp.get("limit"));
        const { offset } = parseAdminListPage(sp);
        const page = await listAdminChatRoomsPaged(query, limit, { offset });
        // 어드민 감사 4단계 재감사: 검색 후보가 상한에 걸리면 partial — 화면에 「결과 일부」
        return NextResponse.json({ ok: true, rooms: page.rows, total: page.total ?? 0, limit, offset, partial: page.partial === true });
      }
      const page = await listAdminChatRoomsPaged(query, clampAdminChatListLimit(sp.get("limit")));
      return NextResponse.json({ ok: true, rooms: page.rows, nextCursor: page.nextCursor, partial: page.partial === true });
    } catch (e) {
      // 어드민 감사 9단계 SY8: 고정 코드만 응답, 원문은 서버 로그
      return serviceErrorResponse(e instanceof Error ? e.message : "list_failed", 500, "list_failed", "[/api/admin/community-messenger/rooms GET]");
    }
  }

  return NextResponse.json({ ok: false, error: "type_required" }, { status: 400 });
}
