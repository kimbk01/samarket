#!/usr/bin/env npx tsx
/**
 * 정보 공유 글 사진 원래 크기 채우기 (info-share-read 2026-12-05 · 마이그레이션 20271205140000_community_post_image_sizes.sql).
 * 새로 올리는 사진은 올리기 API 가 크기를 남긴다. 이 스크립트는 그 전에 올린 사진만 1회 채운다.
 *
 * 대상 = community_posts 의 첨부(images)·본문 `![](url)`·가져온 글 블록(content_blocks) 사진 중 DIBAY post-images 저장소 사진.
 * 이미 크기가 있는 경로는 건너뛴다(다시 실행해도 같은 결과). 쓰는 곳 = community_post_image_sizes 뿐(글·사진 파일은 안 바꿈).
 *
 * 사용:
 *   npx tsx scripts/backfill-community-post-image-sizes.ts            # 확인만 (기본)
 *   npx tsx scripts/backfill-community-post-image-sizes.ts --apply    # 저장
 * 환경: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 */
import { createClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { extractImageUrlsFromInterleavedContent } from "../lib/philife/interleaved-body-markdown";
import { richBlocksImageUrls, type ImportedContentBlock } from "../lib/community/imported-content-blocks";
import { postImageSizeKey } from "../lib/community/post-image-sizes";

/** 글 수 상한 — 운영 2026-12-05 270개. 넘으면 멈추고 알린다(끝없는 반복 금지) */
const MAX_POSTS = 2000;
const PAGE = 200;

async function main() {
  const apply = process.argv.includes("--apply");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("env_missing");
  const sb = createClient(url, key, { auth: { persistSession: false } });

  const paths = new Set<string>();
  let posts = 0;
  for (let from = 0; from < MAX_POSTS; from += PAGE) {
    const { data, error } = await sb
      .from("community_posts")
      .select("id, images, content, content_blocks")
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`posts_read_failed:${error.message}`);
    const rows = (data ?? []) as Array<{ images: unknown; content: string | null; content_blocks: unknown }>;
    for (const r of rows) {
      posts += 1;
      const urls = [
        ...(Array.isArray(r.images) ? (r.images as unknown[]).filter((x): x is string => typeof x === "string") : []),
        ...extractImageUrlsFromInterleavedContent(r.content ?? ""),
        ...(Array.isArray(r.content_blocks) ? richBlocksImageUrls(r.content_blocks as ImportedContentBlock[]) : []),
      ];
      for (const u of urls) {
        const k = postImageSizeKey(u);
        if (k) paths.add(k);
      }
    }
    if (rows.length < PAGE) break;
    if (from + PAGE >= MAX_POSTS) throw new Error("too_many_posts — MAX_POSTS 를 올려 다시 실행");
  }

  const all = [...paths].sort();
  const known = new Set<string>();
  for (let i = 0; i < all.length; i += 40) {
    const { data, error } = await sb.from("community_post_image_sizes").select("path").in("path", all.slice(i, i + 40));
    if (error) throw new Error(`sizes_read_failed:${error.message}`);
    for (const r of (data ?? []) as Array<{ path: string }>) known.add(r.path);
  }
  const todo = all.filter((p) => !known.has(p));
  console.log(JSON.stringify({ posts, imagePaths: all.length, alreadyKnown: known.size, todo: todo.length, apply }));

  let saved = 0;
  const failed: Array<{ path: string; reason: string }> = [];
  for (const path of todo) {
    const { data: blob, error } = await sb.storage.from("post-images").download(path);
    if (error || !blob) {
      failed.push({ path, reason: `download:${error?.message ?? "empty"}` });
      continue;
    }
    const buf = Buffer.from(await blob.arrayBuffer());
    const meta = await sharp(buf, { failOn: "none" }).metadata().catch(() => null);
    /** 저장 때와 같은 기준 — 회전(EXIF) 반영 크기 */
    const rotated = meta && (meta.orientation ?? 1) >= 5;
    const width = rotated ? meta?.height : meta?.width;
    const height = rotated ? meta?.width : (meta?.pageHeight ?? meta?.height);
    if (!width || !height) {
      failed.push({ path, reason: "metadata" });
      continue;
    }
    if (apply) {
      const { error: insErr } = await sb
        .from("community_post_image_sizes")
        .upsert({ path, width, height }, { onConflict: "path", ignoreDuplicates: true });
      if (insErr) {
        failed.push({ path, reason: `insert:${insErr.message}` });
        continue;
      }
    }
    saved += 1;
  }
  console.log(JSON.stringify({ measured: saved, saved: apply ? saved : 0, failed }));
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
