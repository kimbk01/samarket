"use client";

/**
 * 글 상세 사진 원래 크기 전달 (info-share-read 2026-12-05) — 본문·첨부·가져온 글 사진이 같은 값을 쓴다.
 * 값이 없으면(크기 모르는 예전·외부 사진) `PostBodyImage` 가 예전 고정 자리(4:3)를 쓴다.
 */
import { createContext, useContext, type ReactNode } from "react";
import { postImageAspectRatio, type PostImageSizes } from "@/lib/community/post-image-sizes";

const PostImageSizesContext = createContext<PostImageSizes | null>(null);

export function PostImageSizesProvider({ sizes, children }: { sizes: PostImageSizes | null | undefined; children: ReactNode }) {
  return <PostImageSizesContext.Provider value={sizes ?? null}>{children}</PostImageSizesContext.Provider>;
}

/** 이 사진의 CSS aspect-ratio — 모르면 null */
export function usePostImageAspectRatio(url: string): string | null {
  return postImageAspectRatio(useContext(PostImageSizesContext), url);
}
