/**
 * telRING SSOT (Owner 2026-12-02 · `docs/audit/telring-admin-audit-2026-12-02.md` §4·§6-1):
 * 채팅방 유형별 목록은 `/admin/chats?type=…` 한 주소. 옛 주소(`/general`·`/group`·`/trade`)는 같은 조건으로 이동만 한다.
 * Pure — 서버 페이지에서 `redirect()` 인자로 쓴다.
 */
export type ChatRoomListTypeParam = "general_direct" | "group" | "trade" | "store_order";

export function chatRoomTypeListHref(
  type: ChatRoomListTypeParam,
  raw: Record<string, string | string[] | undefined>
): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(raw)) {
    if (k === "type") continue;
    if (typeof v === "string" && v.trim()) sp.set(k, v);
  }
  sp.set("type", type);
  return `/admin/chats?${sp.toString()}`;
}
