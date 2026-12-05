import sharp from "sharp";
import {
  CANONICAL_DERIVATIVE_SPEC,
  STORE_PRODUCT_IMAGES_BUCKET,
  STORE_PRODUCT_LIST_DERIVATIVE_SPEC,
  type CanonicalImageBucket,
  type CanonicalImageSurface,
} from "@/lib/media/canonical-image-contract";
import { normalizeHeicInputBuffer } from "@/lib/media/heic-decode.server";

/** 디코딩 폭탄(작은 파일·거대 픽셀) 방지 — 100MP 초과 입력은 거부 (CM-P2-14) */
const CANONICAL_IMAGE_MAX_INPUT_PIXELS = 100_000_000;

export type CanonicalDerivativeBuffer = {
  surface: CanonicalImageSurface;
  buf: Buffer;
  contentType: "image/webp";
  width: number;
  height: number;
};

/**
 * Build upload-time derivative buffers from a source image.
 * GIF → skip derivatives (original-only, messenger pattern).
 */
export async function buildCanonicalDerivativeBuffers(input: {
  buf: Buffer;
  mimeType: string;
  surfaces: CanonicalImageSurface[];
  /** IMG-01 — store bucket `feed` 는 자르지 않는 목록 규격. 생략 = 기존 규격(post-images). */
  bucket?: CanonicalImageBucket;
}): Promise<CanonicalDerivativeBuffer[]> {
  const mime = (input.mimeType || "").toLowerCase().trim();
  if (mime === "image/gif") return [];

  const normalized = await normalizeHeicInputBuffer({ buf: input.buf, mimeType: mime });
  const base = sharp(normalized.buf, { failOn: "none", limitInputPixels: CANONICAL_IMAGE_MAX_INPUT_PIXELS }).rotate();
  const out: CanonicalDerivativeBuffer[] = [];

  for (const surface of input.surfaces) {
    try {
      let pipeline = base.clone();
      if (surface === "hero") {
        const spec = CANONICAL_DERIVATIVE_SPEC.hero;
        pipeline = pipeline.resize({
          width: spec.width,
          height: spec.height,
          fit: spec.fit,
          withoutEnlargement: true,
        });
      } else if (surface === "feed" && input.bucket === STORE_PRODUCT_IMAGES_BUCKET) {
        const spec = STORE_PRODUCT_LIST_DERIVATIVE_SPEC;
        pipeline = pipeline.resize({
          width: spec.maxEdge,
          height: spec.maxEdge,
          fit: spec.fit,
          withoutEnlargement: true,
        });
      } else if (surface === "detail") {
        const spec = CANONICAL_DERIVATIVE_SPEC.detail;
        pipeline = pipeline.resize({
          width: spec.maxEdge,
          height: spec.maxEdge,
          fit: spec.fit,
          withoutEnlargement: true,
        });
      } else {
        const spec = CANONICAL_DERIVATIVE_SPEC[surface];
        pipeline = pipeline.resize({
          width: spec.maxEdge,
          height: spec.maxEdge,
          fit: spec.fit,
          withoutEnlargement: true,
        });
      }

      const quality =
        surface === "feed" && input.bucket === STORE_PRODUCT_IMAGES_BUCKET
          ? STORE_PRODUCT_LIST_DERIVATIVE_SPEC.quality
          : CANONICAL_DERIVATIVE_SPEC[surface].quality;
      const buf = await pipeline.webp({ quality, effort: 4 }).toBuffer();
      const meta = await sharp(buf, { failOn: "none" }).metadata();
      out.push({
        surface,
        buf,
        contentType: "image/webp",
        width: meta.width ?? 0,
        height: meta.height ?? 0,
      });
    } catch (e) {
      console.error("[buildCanonicalDerivativeBuffers]", surface, e);
    }
  }

  return out;
}

/** Optimize original for post-images upload (WebP, max edge cap). */
export async function optimizePostImageOriginalBuffer(input: {
  buf: Buffer;
  mimeType: string;
  maxEdge?: number;
}): Promise<{ buf: Buffer; contentType: string; ext: string; width: number | null; height: number | null }> {
  const mime = (input.mimeType || "").toLowerCase().trim();
  const maxEdge = input.maxEdge ?? 2560;

  if (mime === "image/gif") {
    /** 저장하는 원본 그대로의 크기 — 글 상세가 사진을 받기 전 자리를 원래 비율로 잡는다 (info-share-read 2026-12-05) */
    const meta = await sharp(input.buf, { failOn: "none", limitInputPixels: CANONICAL_IMAGE_MAX_INPUT_PIXELS })
      .metadata()
      .catch(() => null);
    return {
      buf: input.buf,
      contentType: "image/gif",
      ext: "gif",
      width: meta?.width ?? null,
      height: meta?.pageHeight ?? meta?.height ?? null,
    };
  }

  const normalized = await normalizeHeicInputBuffer({ buf: input.buf, mimeType: mime });
  const base = sharp(normalized.buf, { failOn: "none", limitInputPixels: CANONICAL_IMAGE_MAX_INPUT_PIXELS }).rotate();
  const { data: buf, info } = await base
    .clone()
    .resize({ width: maxEdge, height: maxEdge, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 82, effort: 4 })
    .toBuffer({ resolveWithObject: true });

  return { buf, contentType: "image/webp", ext: "webp", width: info.width ?? null, height: info.height ?? null };
}
