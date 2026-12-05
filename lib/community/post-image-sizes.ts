/**
 * 글 사진 원래 크기 (info-share-read 2026-12-05 · 남은 위험 「사진 받기 전 자리 4:3」 해소).
 * 사진을 올릴 때 서버가 잰 가로·세로를 `community_post_image_sizes`(저장 경로 = 키)에 남기고,
 * 글 상세가 그 값으로 받기 전 자리를 원래 비율로 잡는다 — 받은 뒤 칸 높이가 바뀌지 않는다.
 * 순수 함수 — 클라이언트·서버 공용.
 */
import { parseSupabasePublicObjectUrl } from "@/lib/media/canonical-image-path";

/** 저장 경로 → [가로, 세로] */
export type PostImageSizes = Readonly<Record<string, readonly [number, number]>>;

/** 사진 주소 → 크기 키(post-images 저장 경로). DIBAY 저장소가 아니면 null */
export function postImageSizeKey(url: string | null | undefined): string | null {
  const raw = String(url ?? "").trim();
  if (!raw) return null;
  const parsed = parseSupabasePublicObjectUrl(raw);
  if (!parsed || parsed.bucket !== "post-images") return null;
  try {
    return decodeURIComponent(parsed.path);
  } catch {
    return parsed.path;
  }
}

/** 여러 주소 → 겹치지 않는 크기 키 (최대 60개 — 글 사진 상한 30 + 가져온 글 블록 여유) */
export function collectPostImageSizeKeys(urls: Iterable<string | null | undefined>): string[] {
  const out = new Set<string>();
  for (const u of urls) {
    const k = postImageSizeKey(u);
    if (k) out.add(k);
    if (out.size >= 60) break;
  }
  return [...out].sort();
}

/** CSS aspect-ratio 값 ("가로 / 세로") — 모르면 null */
export function postImageAspectRatio(sizes: PostImageSizes | null | undefined, url: string | null | undefined): string | null {
  if (!sizes) return null;
  const k = postImageSizeKey(url);
  const s = k ? sizes[k] : undefined;
  if (!s) return null;
  const [w, h] = s;
  if (!(w > 0) || !(h > 0)) return null;
  return `${w} / ${h}`;
}
