import { revalidatePath, revalidateTag } from "next/cache";
import { clearPhilifeDefaultSectionTopicsCache } from "@/lib/neighborhood/philife-neighborhood-topics";
import { PHILIFE_FEED_TOPICS_CACHE_TAG } from "@/lib/neighborhood/philife-feed-shared-config-cache.server";
import { COMMUNITY_FEED_PAGE_SHARED_TAG } from "@/lib/neighborhood/community-feed-page-shared.server";
import { COMMUNITY_POST_DETAIL_ALL_TAG } from "@/lib/posts/post-detail-shared-cache.server";
import { adminSettingSharedCacheTag, type AdminSettingSharedKey } from "@/lib/admin-settings/admin-setting-shared-cache.server";
import { resetCommunityFeedOpsInstanceCaches } from "@/lib/community-feed/community-ops-settings";

/**
 * 정보 공유 어드민 저장 뒤 앱 캐시 비우기 — 단일 경로 (정보 공유 6단계 F6 · 설계 §4-6 F6 · 시안 §4-11).
 *
 * 주제·섹션·피드 설정이 앱에 늦게 나오던 원인 = 캐시 3겹:
 *  1) 서버 인스턴스 메모리(`loadPhilifeDefaultSectionTopics` 메모 · 금칙어·댓글 길이 60초 메모)
 *  2) 인스턴스 공유 Data Cache(`unstable_cache` 태그: 주제 RPC · 글 목록 · 글 상세 · 관리자 설정 키)
 *  3) 엣지(CDN) — `/api/philife/neighborhood-topic-options` 의 `s-maxage` (이 단계에서 엣지 캐시를 끔, 라우트 주석 참고)
 *
 * 다른 인스턴스의 1)번 메모리는 여기서 지울 수 없다 — 주제 메모는 2)번 공유 캐시 위에 얹혀 있어 2)번을 비우면
 * 다음 메모 만료(짧은 TTL) 뒤 새 값, 금칙어·댓글 길이 메모는 최대 60초 (화면 안내 문구로 알린다).
 *
 * 반환 `"cleared"` = 모든 무효화 호출이 오류 없이 끝남 · `"failed"` = 하나라도 던짐(요청 밖 등) → 화면은 경고 배너.
 * 기존 helper 들은 오류를 삼키므로(저장 흐름 보호) 여기서는 `revalidateTag`·`revalidatePath` 를 직접 불러 결과를 센다.
 */
export type InfoShareAppCacheResult = "cleared" | "failed";

export function clearInfoShareAppCaches(opts?: {
  /** 함께 비울 관리자 설정 공유 캐시 키 */
  settingKeys?: readonly AdminSettingSharedKey[];
  /** 커뮤니티 운영 설정(금칙어·길이) 인스턴스 메모도 비울지 */
  feedOps?: boolean;
}): InfoShareAppCacheResult {
  let ok = true;
  const step = (fn: () => void) => {
    try {
      fn();
    } catch {
      ok = false;
    }
  };
  step(() => clearPhilifeDefaultSectionTopicsCache());
  if (opts?.feedOps) step(() => resetCommunityFeedOpsInstanceCaches());
  step(() => {
    const tags = [
      PHILIFE_FEED_TOPICS_CACHE_TAG,
      COMMUNITY_FEED_PAGE_SHARED_TAG,
      COMMUNITY_POST_DETAIL_ALL_TAG,
      ...(opts?.settingKeys ?? []).map(adminSettingSharedCacheTag),
    ];
    let tagFailed = false;
    for (const tag of tags) {
      try {
        revalidateTag(tag, { expire: 0 });
      } catch {
        tagFailed = true;
      }
    }
    if (tagFailed) throw new Error("revalidate_tag_failed");
  });
  step(() => revalidatePath("/philife", "page"));
  return ok ? "cleared" : "failed";
}
