"use client";

import Link from "next/link";

type Props = {
  tags: string[];
};

/**
 * 본문 바로 아래 `#태그` — 레거시(당근 동네생활): 제목 없이 파란 글자 16px (info-share-read-audit-2026-12-05 §4 T2 · §6 ⑤).
 * 작성자가 쓴 해시태그라 「추천 태그」라 부르지 않는다. 누르면 그 태그 글 목록(`/philife?tag=`).
 */
export function CommunityPostDetailTags({ tags }: Props) {
  if (tags.length === 0) return null;

  return (
    <ul className="m-0 mt-4 flex list-none flex-wrap gap-x-2 gap-y-1 p-0" data-testid="community-post-detail-tags">
      {tags.map((tag) => {
        const q = tag.startsWith("#") ? tag.slice(1) : tag;
        const href = `/philife?tag=${encodeURIComponent(q)}`;
        return (
          <li key={tag}>
            <Link href={href} className="text-[16px] font-normal leading-[1.5] text-[#217CF9] active:opacity-70">
              {tag.startsWith("#") ? tag : `#${tag}`}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
