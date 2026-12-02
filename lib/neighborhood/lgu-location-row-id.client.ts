/**
 * 시/군 LGU → `locations` 행 id (브라우저용) — 서버 `lguLocationRowId`(`lib/neighborhood/lgu-location.server.ts`)와 같은 계산
 * (`deterministicUuid("samarket_neighborhood_location", "lgu:<id>:")` = SHA-256 앞 128비트 → UUID v4 모양).
 * 관리자 게시글 상세에서 「고른 동네 = 지금 동네」를 이름이 아니라 행 id 로 비교한다 (같은 이름의 다른 시/군 구분 · 3단계 재감사).
 */
export async function lguLocationRowIdClient(lguId: string): Promise<string | null> {
  const id = lguId.trim();
  if (!id || typeof crypto === "undefined" || !crypto.subtle) return null;
  const bytes = new TextEncoder().encode(`samarket_neighborhood_location:lgu:${id}:`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const h = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
  const byte = parseInt(h.slice(15, 17), 16);
  const d = ((byte & 0x3f) | 0x80).toString(16).padStart(2, "0") + h.slice(17, 19);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(12, 15)}-${d}-${h.slice(19, 31)}`;
}
