/**
 * 인트로 남은 일 §4-6 (2026-11-30 · Owner 「결정 사항은 일반적인 권장사항으로 진행」): 올리다 멈춘 초안 정리 후보 고르기.
 * 24시간 넘었고 웹 인트로 초안 문서가 가리키지 않는 파일만 · 목록·문서를 못 읽으면 지우지 않음.
 */
import { describe, expect, it } from "vitest";
import { collectLaunchIntroOrphanDrafts, LAUNCH_INTRO_DRAFT_ORPHAN_GRACE_MS } from "@/lib/launch-intro/server";

const NOW = Date.parse("2026-11-30T12:00:00Z");
const OLD = new Date(NOW - LAUNCH_INTRO_DRAFT_ORPHAN_GRACE_MS - 1000).toISOString();
const NEW = new Date(NOW - 60 * 1000).toISOString();

function scene(draftPath: string) {
  return {
    background: { media: null },
    media: { asset: { sha256: "a".repeat(64), mime: "image/png", bytes: 1, width: 1080, height: 1920, draftPath } },
    logo: null,
    decorations: [],
  };
}

function sb(opts: {
  objects: { name: string; created_at: string | null }[];
  docs?: unknown[];
  listError?: boolean;
  docsError?: boolean;
}) {
  return {
    storage: {
      from: () => ({
        list: async () => (opts.listError ? { data: null, error: { message: "x" } } : { data: opts.objects, error: null }),
      }),
    },
    from: () => ({
      select: async () =>
        opts.docsError ? { data: null, error: { message: "x" } } : { data: (opts.docs ?? []).map((d) => ({ document: d })), error: null },
    }),
  } as never;
}

describe("collectLaunchIntroOrphanDrafts", () => {
  it("24시간 넘은 + 초안 문서가 안 쓰는 파일만 고른다", async () => {
    const res = await collectLaunchIntroOrphanDrafts(
      sb({
        objects: [
          { name: "old-orphan.png", created_at: OLD },
          { name: "old-used.png", created_at: OLD },
          { name: "new-orphan.png", created_at: NEW },
          { name: "no-date.png", created_at: null },
        ],
        docs: [{ scenes: [scene("draft/old-used.png")] }],
      }),
      NOW
    );
    expect(res).toEqual({ ok: true, paths: ["draft/old-orphan.png"] });
  });

  it("저장소 목록·초안 문서를 못 읽으면 아무것도 고르지 않는다", async () => {
    const objects = [{ name: "old-orphan.png", created_at: OLD }];
    expect(await collectLaunchIntroOrphanDrafts(sb({ objects, listError: true }), NOW)).toEqual({ ok: false, paths: [] });
    expect(await collectLaunchIntroOrphanDrafts(sb({ objects, docsError: true }), NOW)).toEqual({ ok: false, paths: [] });
  });

  it("모양이 어긋난 문서도 정리를 막지 않고, 그 문서 글자에 나오는 초안 경로는 지킨다", async () => {
    const used = "draft/11111111-2222-4333-8444-555555555555.png";
    const res = await collectLaunchIntroOrphanDrafts(
      sb({
        objects: [
          { name: "11111111-2222-4333-8444-555555555555.png", created_at: OLD },
          { name: "old-orphan.png", created_at: OLD },
        ],
        docs: [{ scenes: null, legacy: { file: used } }],
      }),
      NOW
    );
    expect(res).toEqual({ ok: true, paths: ["draft/old-orphan.png"] });
  });
});
