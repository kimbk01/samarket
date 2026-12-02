import { NextResponse, type NextRequest } from "next/server";
import { requireTradeChatAdmin } from "@/lib/admin/chat-admin/chat-admin-guards";
import { loadLegacyOnlyTradeChats } from "@/lib/admin-chats/legacy-only-trade-chats";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/chats/trade-legacy — 앱 채팅방(CM)이 없는 과거 거래 채팅 (설계 §3-6).
 * `{ count, productChatIds, chatRoomIds }` — 채팅방 목록 안내 줄 건수와 레거시 거래 기록 화면 행이 같은 판정.
 * `?countOnly=1` — 건수만 (거래 채팅방 목록 안내 줄 · 최종 감사 B2: id 배열 전체를 싣지 않는다).
 */
export async function GET(req: NextRequest) {
  const admin = await requireTradeChatAdmin();
  if (!admin.ok) return admin.response;
  try {
    const result = await loadLegacyOnlyTradeChats(admin.sb);
    if (req.nextUrl.searchParams.get("countOnly") === "1") return NextResponse.json({ ok: true, count: result.count });
    return NextResponse.json({ ok: true, ...result });
  } catch {
    return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
  }
}
