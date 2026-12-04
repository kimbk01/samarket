/**
 * 실기 2026-12-04 10:27~10:28 (Xiaomi 104 · 운영 5bbf02c): 인터넷이 끊긴 동안 받지 못한 마켓 카드 사진이
 * 인터넷이 돌아와도 「사진 없음」으로 남음(운영 DB: 해당 글 3개 모두 사진 1장 있음).
 * 구조 확인 — 실패 표시를 연결 복귀 때만 푸는 기존 공통 훅(`lib/app-resume/use-retry-on-reconnect.ts`, 실패 중에만 등록·복귀 순번당 1회)에 연결.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("PostCard 사진 실패 — 연결 복귀 때 다시 받기", () => {
  const src = readFileSync("components/post/PostCard.tsx", "utf8");
  it("공통 훅을 연결 복귀 전용으로 쓴다", () => {
    expect(src).toContain('import { useRetryOnReconnect } from "@/lib/app-resume/use-retry-on-reconnect";');
    expect(src).toContain('const RETRY_ON_RECONNECT_ONLY = ["reconnect"] as const;');
    expect(src).toContain(
      'useRetryOnReconnect("trade-card-thumb", thumbnailFailed, () => setThumbnailFailed(false), RETRY_ON_RECONNECT_ONLY);'
    );
  });
});
