"use client";

import { useLayoutEffect } from "react";
import { noteCommunityPostDetailLoadingMounted } from "@/lib/community/open-community-post";

/**
 * 글 읽기 로딩 뼈대가 떠 있는 동안을 첫 화면 층에 알린다 (라운지 목록 카드 SSOT 설계 §6 9번).
 * 뼈대가 내려가면(실제 화면·없는 글·오류) 첫 화면 층이 걷힌다. 그리는 것 없음.
 */
export function CommunityPostDetailLoadingMark() {
  useLayoutEffect(() => noteCommunityPostDetailLoadingMounted(), []);
  return null;
}
