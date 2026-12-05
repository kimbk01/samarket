/**
 * 정보 공유 어드민 글 칸 공용 검증 (설계 `docs/audit/info-share-admin-ssot-audit-2026-12-01.md` §4-3 C1·C2·C8).
 * 관리자 글 쓰기·게시글 상세 수정·공지 수정이 같은 규칙을 쓴다. 서버 전용.
 *
 * - 사진: DIBAY `post-images` 공개 주소만(관리자가 `/api/philife/upload-image` 로 올린 사본) · 이미 글에 있던 주소는 그대로 허용 ·
 *   상한 = 회원 글과 같은 `COMMUNITY_MEMBER_POST_MAX_IMAGES`(30장) · 조용히 자르지 않고 400.
 *   주소 검사 `isDibayPostImageUrl` 은 경로(`/storage/v1/object/public/post-images/`)만 보므로, 관리자 경로는 호스트도
 *   DIBAY Supabase(`NEXT_PUBLIC_SUPABASE_URL`)와 같은지 본다(`isAdminAllowedPostImageUrl` · 3단계 재감사 7).
 *   본문 `![](url)`·서식 블록에서 들어온 사진도 같은 검사(`validateAdminMergedImages`).
 * - 동네: 회원 글쓰기와 같은 시/군 LGU(`lgu:<PSGC>:`) 하나 — `ensureLguLocationId` + 공개 단계 이름(`formatAddress` public)으로 location_id·region_label·region_lgu_id.
 * - 질문 표시: 주제의 `community_topics.allow_question` 이 켜진 경우에만.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isDibayPostImageUrl } from "@/lib/community/imported-content-blocks";
import { COMMUNITY_MEMBER_POST_MAX_IMAGES } from "@/lib/philife/post-body-images";
import { ensureLguLocationId, parseLguLocationKey } from "@/lib/neighborhood/lgu-location.server";
import { communityPublicCityFromLguId } from "@/lib/community/community-post-public-region";

export type AdminPostImagesParse =
  | { ok: true; images: string[] }
  | { ok: false; error: "invalid_images" | "image_not_allowed" | "too_many_images"; max?: number };

function safeUrl(u: string): boolean {
  return u.length > 0 && u.length < 2048 && (u.startsWith("https://") || u.startsWith("http://")) && !/\s|["'<>]/.test(u);
}

/** DIBAY Supabase 저장소 호스트인가 — 환경변수가 없으면(시험·로컬) 경로 검사만 */
export function isDibayStorageHost(u: string): boolean {
  const base = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim();
  if (!base) return true;
  try {
    return new URL(u).host === new URL(base).host;
  } catch {
    return false;
  }
}

/** 관리자 경로에서 새로 들어오는 사진 주소 — 안전한 문자열 + post-images 경로 + DIBAY 호스트 */
export function isAdminAllowedPostImageUrl(u: string): boolean {
  return safeUrl(u) && isDibayPostImageUrl(u) && isDibayStorageHost(u);
}

/** 본문·블록·후보를 합친 최종 사진 목록 검사 — 이미 글에 있던 주소(grandfathered)만 예외 */
export function validateAdminMergedImages(merged: readonly string[], grandfathered: Iterable<unknown>): boolean {
  const keep = new Set([...grandfathered].map((u) => (typeof u === "string" ? u.trim() : "")).filter(Boolean));
  return merged.every((u) => keep.has(u) || isAdminAllowedPostImageUrl(u));
}

/** 관리자가 보낸 사진 순서 목록 검증 — 중복 제거, 순서 유지 */
export function parseAdminPostImages(raw: unknown, previous: readonly unknown[] = []): AdminPostImagesParse {
  if (!Array.isArray(raw)) return { ok: false, error: "invalid_images" };
  const grandfathered = new Set(previous.map((u) => (typeof u === "string" ? u.trim() : "")).filter(Boolean));
  const out: string[] = [];
  const seen = new Set<string>();
  for (const x of raw) {
    if (typeof x !== "string") return { ok: false, error: "invalid_images" };
    const u = x.trim();
    if (!u || seen.has(u)) continue;
    if (!grandfathered.has(u) && !isAdminAllowedPostImageUrl(u)) return { ok: false, error: "image_not_allowed" };
    seen.add(u);
    out.push(u);
  }
  if (out.length > COMMUNITY_MEMBER_POST_MAX_IMAGES) {
    return { ok: false, error: "too_many_images", max: COMMUNITY_MEMBER_POST_MAX_IMAGES };
  }
  return { ok: true, images: out };
}

/** `1381300000` · `KR:11110` · `lgu:1381300000:` 모두 받는다 */
export function normalizeAdminLguId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (!s) return null;
  return parseLguLocationKey(s.startsWith("lgu:") ? s : `lgu:${s}:`);
}

export type AdminPostLocation =
  | { ok: true; locationId: string; regionLabel: string; regionLguId: string }
  | { ok: false; error: "location_invalid" | "location_persist_failed" };

/** 회원 글쓰기와 같은 동네 저장값 — 시/군 LGU 의 `locations` 행 id + 공개 시/군 이름 */
export async function resolveAdminPostLocation(sb: SupabaseClient, raw: unknown): Promise<AdminPostLocation> {
  const lguId = normalizeAdminLguId(raw);
  const name = communityPublicCityFromLguId(lguId);
  if (!lguId || !name) return { ok: false, error: "location_invalid" };
  const locationId = await ensureLguLocationId(sb, lguId);
  if (!locationId) return { ok: false, error: "location_persist_failed" };
  return { ok: true, locationId, regionLabel: name, regionLguId: lguId };
}

/** 주제의 질문 허용 여부 (`community_topics.allow_question`) — 행이 없으면 false */
export async function loadTopicAllowQuestion(sb: SupabaseClient, topicId: string | null | undefined): Promise<boolean> {
  const id = String(topicId ?? "").trim();
  if (!id) return false;
  const { data } = await sb.from("community_topics").select("allow_question").eq("id", id).maybeSingle();
  return (data as { allow_question?: boolean } | null)?.allow_question === true;
}

/** `community_post_images` 미러 — 회원 PATCH 와 같은 delete→insert */
export async function syncAdminPostImageRows(sb: SupabaseClient, postId: string, images: readonly string[]): Promise<boolean> {
  const { error: delErr } = await sb.from("community_post_images").delete().eq("post_id", postId);
  if (delErr) {
    console.error("[community-admin-post-fields] post_images delete", delErr.message);
    return false;
  }
  if (images.length === 0) return true;
  const { error } = await sb
    .from("community_post_images")
    .insert(images.map((url, i) => ({ post_id: postId, image_url: url, storage_path: "", sort_order: i })));
  if (error) {
    console.error("[community-admin-post-fields] post_images insert", error.message);
    return false;
  }
  return true;
}
