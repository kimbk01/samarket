import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  classifyCommunityFeedBodyError,
  classifyCommunityFeedParseError,
  classifyCommunityFeedResponseError,
  communityFeedContentKey,
  communityFeedListEnd,
  communityFeedLoadMoreArmed,
  communityFeedUsesUntaggedCache,
  decideCommunityFeedFailure,
  communityFeedFailureSurface,
} from "@/lib/community/community-feed-failure-policy";

/**
 * 설계 `docs/audit/network-error-ui-ssot-audit-2026-12-05.md` §7 라운지 피드 1~6 — 예전 동작에서 실패, 새 동작에서 통과.
 */

describe("§7-1 다음 쪽 실패가 목록 끝처럼 보이지 않는다", () => {
  it("다음 쪽 실패 뒤 hasMore 가 남아 있으면 「모든 글을 불러왔어요」 대신 「불러오지 못했어요」", () => {
    const d = decideCommunityFeedFailure({ append: true, rowsVisible: true, kind: "server" });
    // 예전: stopLoadMore=true → hasMore=false → 「모든 글을 불러왔어요」
    const hasMore = d.stopLoadMore ? false : true;
    expect(communityFeedListEnd({ hasMore, loadMoreFailed: d.markLoadMoreFailed, postCount: 20 })).toBe(
      "load_more_failed"
    );
  });

  it("정말 끝(hasMore=false · 실패 없음)일 때만 「모든 글을 불러왔어요」 · 글 없으면 아무것도", () => {
    expect(communityFeedListEnd({ hasMore: false, loadMoreFailed: false, postCount: 3 })).toBe("all_loaded");
    expect(communityFeedListEnd({ hasMore: true, loadMoreFailed: false, postCount: 3 })).toBeNull();
    expect(communityFeedListEnd({ hasMore: false, loadMoreFailed: true, postCount: 3 })).toBe("load_more_failed");
    expect(communityFeedListEnd({ hasMore: false, loadMoreFailed: false, postCount: 0 })).toBeNull();
  });

  it("실패 표시가 켜진 동안 무한 스크롤 관찰을 멈추고(실패 요청 되풀이 없음), 풀리면 다시 켠다", () => {
    const base = { hasMore: true, loading: false, loadingMore: false };
    expect(communityFeedLoadMoreArmed({ ...base, loadMoreFailed: true })).toBe(false);
    expect(communityFeedLoadMoreArmed({ ...base, loadMoreFailed: false })).toBe(true);
    expect(communityFeedLoadMoreArmed({ ...base, hasMore: false, loadMoreFailed: false })).toBe(false);
    expect(communityFeedLoadMoreArmed({ ...base, loadingMore: true, loadMoreFailed: false })).toBe(false);
  });
});

describe("§7-2 해시태그도 질의의 일부", () => {
  const base = { sessionKey: "global", category: "", neighborOnly: false, sort: "latest" };
  it("태그가 바뀌면 질의 키가 달라 이전 글이 이 질의 소유가 아니다", () => {
    expect(communityFeedContentKey({ ...base, tag: "" })).not.toBe(communityFeedContentKey({ ...base, tag: "맛집" }));
    expect(communityFeedContentKey({ ...base, tag: "맛집" })).not.toBe(communityFeedContentKey({ ...base, tag: "여행" }));
    expect(communityFeedContentKey({ ...base, tag: "맛집" })).toBe(communityFeedContentKey({ ...base, tag: "맛집" }));
  });

  it("태그 질의는 태그 없는 저장본·시드를 쓰지 않는다", () => {
    expect(communityFeedUsesUntaggedCache("")).toBe(true);
    expect(communityFeedUsesUntaggedCache("맛집")).toBe(false);
  });
});

describe("§7-3·4 응답 오류 분류", () => {
  it("403(account_restricted · author_filter_requires_self 등)은 권한 실패", () => {
    expect(classifyCommunityFeedResponseError({ status: 403, code: "account_restricted" })).toEqual({
      kind: "failure",
      failure: "forbidden",
    });
    expect(classifyCommunityFeedResponseError({ status: 403, code: "author_filter_requires_self" })).toEqual({
      kind: "failure",
      failure: "forbidden",
    });
    expect(classifyCommunityFeedParseError(403)).toBe("forbidden");
  });

  it("server_config 는 안내 상자가 아니라 실패(상자 없음) · 그 밖 4xx·5xx·해석 실패도 일반 실패", () => {
    expect(classifyCommunityFeedResponseError({ status: 500, code: "server_config" })).toEqual({
      kind: "failure",
      failure: "server",
    });
    expect(classifyCommunityFeedResponseError({ status: 503, code: "feed_viewer_filter_failed" })).toEqual({
      kind: "failure",
      failure: "server",
    });
    expect(classifyCommunityFeedResponseError({ status: 400, code: "" })).toEqual({ kind: "failure", failure: "server" });
    expect(classifyCommunityFeedParseError(502)).toBe("server");
  });

  it("안내 상자는 잘못된 주제·이웃 로그인 안내만 (예전 그대로)", () => {
    expect(classifyCommunityFeedResponseError({ status: 400, code: "invalid_category" })).toEqual({ kind: "notice" });
    expect(classifyCommunityFeedResponseError({ status: 401, code: "neighbor_only_requires_login" })).toEqual({
      kind: "notice",
    });
  });
});

/** 구조 확인 — 화면이 위 규칙을 실제로 쓰는지(규칙 자체는 위 동작 시험) */
describe("구조 확인 — CommunityFeed 가 규칙을 쓴다", () => {
  const src = readFileSync(join(process.cwd(), "components/community/CommunityFeed.tsx"), "utf8");

  it("다음 쪽 실패는 hasMore 를 끄지 않고, 목록 끝 한 줄·관찰 멈춤·복귀 때 해제를 쓴다", () => {
    expect(src).toContain("communityFeedLoadMoreArmed({ hasMore, loadMoreFailed, loading, loadingMore })");
    expect(src).toContain("<LoadMoreFailedRow onRetry={retryLoadMoreAfterFailure}");
    expect(src).toContain('useRetryOnReconnect("community-feed-more", loadMoreFailed, resumeLoadMoreAfterFailure)');
    expect(src).not.toMatch(/if \(append\) setHasMore\(false\)/);
  });

  it("질의 키에 태그 · 태그 질의는 저장본 읽기·쓰기 안 함", () => {
    expect(src).toMatch(/communityFeedContentKey\(\{[\s\S]*?tag: tagFilter,[\s\S]*?\}\)/);
    expect(src).toContain("communityFeedUsesUntaggedCache(tagFilter)");
  });

  it("첫 쪽 자동 다시 읽기는 규칙이 준 복귀 신호로 등록", () => {
    expect(src).toContain("firstPageRetryTriggers ?? undefined");
    expect(src).toContain('reason={feedLoadFailed === "forbidden" ? "forbidden" : "auto"}');
  });
});

describe("재감사 결함 7 — 첫 쪽 실패 표시 자리", () => {
  it("운영 글만 보이고 피드 글이 없으면 좁은 실패 칸(고치기 전: 아무 표시 없음)", () => {
    expect(communityFeedFailureSurface({ failed: true, noticeShown: false, postCount: 0, operatorPostCount: 2 })).toBe("compact");
  });
  it("글도 운영 글도 없으면 실패 화면", () => {
    expect(communityFeedFailureSurface({ failed: true, noticeShown: false, postCount: 0, operatorPostCount: 0 })).toBe("screen");
  });
  it("피드 글이 보이거나 안내 상자가 있거나 실패가 아니면 표시 없음", () => {
    expect(communityFeedFailureSurface({ failed: true, noticeShown: false, postCount: 3, operatorPostCount: 1 })).toBeNull();
    expect(communityFeedFailureSurface({ failed: true, noticeShown: true, postCount: 0, operatorPostCount: 0 })).toBeNull();
    expect(communityFeedFailureSurface({ failed: false, noticeShown: false, postCount: 0, operatorPostCount: 0 })).toBeNull();
  });
  it("피드가 이 규칙으로 자리를 고른다 (구조 확인)", () => {
    const src = readFileSync(join(process.cwd(), "components/community/CommunityFeed.tsx"), "utf8");
    expect(src).toContain("communityFeedFailureSurface({");
    expect(src).toContain('compact={feedFailureSurface === "compact"}');
  });
});

describe("재감사 낮음 6 — 응답 머리 200 뒤 본문 받다 끊김은 네트워크 실패", () => {
  it("TypeError(본문 받다 연결 끊김)·AbortError·시간 초과 = network", () => {
    // 예전(classifyCommunityFeedParseError): 셋 다 "server" → 연결 복귀 자동 다시 읽기에서 빠짐
    expect(classifyCommunityFeedBodyError(new TypeError("network error"), 200, false)).toBe("network");
    expect(classifyCommunityFeedBodyError(new DOMException("aborted", "AbortError"), 200, false)).toBe("network");
    expect(classifyCommunityFeedBodyError({ name: "AbortError" }, 200, false)).toBe("network");
    expect(classifyCommunityFeedBodyError(new SyntaxError("x"), 200, true)).toBe("network");
  });

  it("SyntaxError(본문은 왔는데 JSON 아님) = 지금처럼 403 권한 · 그 밖 서버", () => {
    expect(classifyCommunityFeedBodyError(new SyntaxError("Unexpected token"), 200, false)).toBe("server");
    expect(classifyCommunityFeedBodyError(new SyntaxError("Unexpected token"), 500, false)).toBe("server");
    expect(classifyCommunityFeedBodyError(new SyntaxError("Unexpected token"), 403, false)).toBe("forbidden");
  });

  it("본문 끊김 → 연결 복귀·앱 복귀 첫 쪽 다시 읽기 등록 (글 없음: 실패 화면 + 연결 복귀 · 글 있음: 상자 없이 연결 복귀)", () => {
    const kind = classifyCommunityFeedBodyError(new TypeError("network error"), 200, false);
    const empty = decideCommunityFeedFailure({ append: false, rowsVisible: false, kind });
    expect(empty.showFailureScreen).toBe(true);
    expect(empty.retryFirstPageOn).toContain("reconnect");
    const withRows = decideCommunityFeedFailure({ append: false, rowsVisible: true, kind });
    expect(withRows.showFailureScreen).toBe(false);
    expect(withRows.retryFirstPageOn).toContain("reconnect");
    // 예전 분류(서버)였다면: 글 없음 = 등록 없음 · 글 있음 = 앱 복귀만
    const old = classifyCommunityFeedParseError(200);
    expect(decideCommunityFeedFailure({ append: false, rowsVisible: false, kind: old }).retryFirstPageOn).toBeNull();
    expect(decideCommunityFeedFailure({ append: false, rowsVisible: true, kind: old }).retryFirstPageOn).not.toContain("reconnect");
  });
});
