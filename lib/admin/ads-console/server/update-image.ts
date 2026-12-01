/**
 * 광고 폼 그림 → 파일로 다시 읽기 (팝업·당겨서 새로고침·인트로처럼 기존 경로가 「파일」을 받는 종류).
 * 폼의 그림 부품은 기존 업로드 API 로 올린 **공개 저장소 주소**를 준다 — 서버는 우리 저장소 주소만 읽는다
 * (다른 주소는 거절: 서버가 아무 주소나 읽지 않게).
 */
import "server-only";

const MAX_BYTES = 12 * 1024 * 1024;

const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" };

/** 우리 저장소 공개 주소인가 (순수 — 시험 공용) */
export function isOwnStoragePublicUrl(url: string, supabaseUrl: string | null | undefined): boolean {
  try {
    const u = new URL(url);
    const base = new URL(String(supabaseUrl ?? ""));
    return u.protocol === "https:" && u.origin === base.origin && u.pathname.startsWith("/storage/v1/object/public/");
  } catch {
    return false;
  }
}

export async function fetchOwnStorageImage(
  url: string
): Promise<{ ok: true; bytes: Uint8Array; mime: string; ext: string } | { ok: false; error: string }> {
  if (!isOwnStoragePublicUrl(url, process.env.NEXT_PUBLIC_SUPABASE_URL)) return { ok: false, error: "image_url_not_allowed" };
  let res: Response;
  try {
    res = await fetch(url, { cache: "no-store", redirect: "error" });
  } catch {
    return { ok: false, error: "image_fetch_failed" };
  }
  if (!res.ok) return { ok: false, error: "image_fetch_failed" };
  const mime = String(res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  const ext = EXT[mime];
  if (!ext) return { ok: false, error: "image_type_invalid" };
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.byteLength > MAX_BYTES) return { ok: false, error: "image_too_large" };
  return { ok: true, bytes: buf, mime, ext };
}

export function imageFile(img: { bytes: Uint8Array; mime: string; ext: string }, base: string): File {
  // 새 ArrayBuffer 로 복사 — `File` 은 SharedArrayBuffer 바탕 배열을 받지 않는다 (형 검사 · 실제 값은 같다)
  const copy = new Uint8Array(img.bytes.byteLength);
  copy.set(img.bytes);
  return new File([copy], `${base}.${img.ext}`, { type: img.mime });
}
