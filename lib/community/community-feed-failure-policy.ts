/**
 * 라운지 정보공유 피드 — 불러오기 실패 처리 규칙 (순수 함수 · 시험 대상).
 * 설계 `docs/audit/network-error-ui-ssot-audit-2026-12-05.md` §2 결함 1·3 · §5-1 (Owner 「승인, 구현 진행」 2026-12-05) ·
 * §7 남은 위험 1~6 (Owner 「24건 모두 구현」 2026-12-05).
 *
 * - 다음 쪽 실패(원인 무관): 「모든 글을 불러왔어요」로 보이지 않게 `hasMore` 는 그대로 두고 다음 쪽 실패 표시만 켠다.
 *   표시가 켜진 동안 무한 스크롤 관찰은 멈추고(실패 요청 되풀이 없음) 목록 끝에 「불러오지 못했어요 · 다시 시도」.
 *   연결 복귀·앱 복귀 때 표시를 풀어 관찰을 다시 켠다(복귀 순번당 자동 1회) (§7-1).
 * - 이 질의의 글이 화면에 있으면: 상자 없이 내용 그대로 · 무한 스크롤 유지. 네트워크 실패면 연결 복귀·앱 복귀 때 첫 쪽 1회,
 *   서버 오류면 앱 복귀 때만 1회(§7-5), 권한 오류는 다시 받아도 같으므로 등록하지 않는다.
 * - 글이 없으면: 단일 실패 화면(`LoadFailureState`) + 무한 스크롤 끔. 권한 오류(403)는 버튼 없는 권한 화면(§7-3).
 */
import type { AppResumeTrigger } from "@/lib/app-resume/app-resume-coordinator";

/** 실패 종류 — 네트워크(끊김·시간 초과) / 서버(4xx·5xx·응답 해석 실패) / 권한(403) */
export type CommunityFeedFailureKind = "network" | "server" | "forbidden";

export const COMMUNITY_FEED_RETRY_ON_RESUME_AND_RECONNECT: readonly AppResumeTrigger[] = ["resume", "reconnect"];
export const COMMUNITY_FEED_RETRY_ON_RESUME_ONLY: readonly AppResumeTrigger[] = ["resume"];

export type CommunityFeedFailureDecision = {
  /** 단일 실패 화면을 그린다 */
  showFailureScreen: boolean;
  /** 실패 화면 모양 — 권한 오류는 버튼 없는 권한 화면 */
  failureReason: "auto" | "forbidden";
  /** 무한 스크롤(`hasMore`)을 끈다 — 첫 쪽 실패 + 글 없음일 때만 */
  stopLoadMore: boolean;
  /** 다음 쪽 실패 표시를 켠다(`hasMore` 는 건드리지 않음) */
  markLoadMoreFailed: boolean;
  /** 첫 쪽 다시 읽기를 등록할 복귀 신호 — null 이면 등록 안 함 */
  retryFirstPageOn: readonly AppResumeTrigger[] | null;
};

export function decideCommunityFeedFailure(input: {
  append: boolean;
  rowsVisible: boolean;
  kind: CommunityFeedFailureKind;
}): CommunityFeedFailureDecision {
  const failureReason = input.kind === "forbidden" ? "forbidden" : "auto";
  if (input.append) {
    return {
      showFailureScreen: false,
      failureReason,
      stopLoadMore: false,
      markLoadMoreFailed: true,
      retryFirstPageOn: null,
    };
  }
  if (input.rowsVisible) {
    return {
      showFailureScreen: false,
      failureReason,
      stopLoadMore: false,
      markLoadMoreFailed: false,
      retryFirstPageOn:
        input.kind === "network"
          ? COMMUNITY_FEED_RETRY_ON_RESUME_AND_RECONNECT
          : input.kind === "server"
            ? COMMUNITY_FEED_RETRY_ON_RESUME_ONLY
            : null,
    };
  }
  return {
    showFailureScreen: true,
    failureReason,
    stopLoadMore: true,
    markLoadMoreFailed: false,
    retryFirstPageOn: input.kind === "network" ? COMMUNITY_FEED_RETRY_ON_RESUME_AND_RECONNECT : null,
  };
}

/**
 * 응답 오류(`!res.ok || !j.ok`)를 안내 상자로 보일지, 실패로 처리할지.
 * 안내 상자는 잘못된 주제(주제 초기화)·이웃 로그인 안내만 — `server_config` 등 그 밖은 실패(상자 없음, §7-4).
 * 403 은 권한 실패(§7-3).
 */
const COMMUNITY_FEED_NOTICE_CODES = new Set(["invalid_category", "neighbor_only_requires_login"]);

export function classifyCommunityFeedResponseError(input: {
  status: number;
  code: string;
}): { kind: "notice" } | { kind: "failure"; failure: Exclude<CommunityFeedFailureKind, "network"> } {
  if (input.status === 403) return { kind: "failure", failure: "forbidden" };
  if (COMMUNITY_FEED_NOTICE_CODES.has(input.code)) return { kind: "notice" };
  return { kind: "failure", failure: "server" };
}

/** 응답 본문 해석 실패 — 403 이면 권한, 그 밖은 서버 실패 */
export function classifyCommunityFeedParseError(status: number): Exclude<CommunityFeedFailureKind, "network"> {
  return status === 403 ? "forbidden" : "server";
}

/**
 * 응답 본문 받기·해석 실패 — 응답 머리(200 등)는 왔는데 본문에서 실패한 경우 (재감사 낮음 6).
 * - 시간 초과(우리 타이머가 끊음)·TypeError(본문 받다 연결 끊김)·AbortError(DOMException 포함) = **네트워크** —
 *   연결 복귀 자동 다시 읽기 대상. 예전엔 전부 「서버 실패」로 분류돼 연결이 돌아와도 실패 화면이 남았다.
 * - SyntaxError(본문은 다 왔는데 JSON 이 아님) 등 그 밖 = 지금처럼 403 이면 권한, 아니면 서버 실패.
 * 교체로 끊긴 요청(시간 초과 아님 AbortError)을 「취소」로 볼지는 부르는 쪽이 먼저 가린다(첫 요청 catch 와 같은 규칙).
 */
export function classifyCommunityFeedBodyError(err: unknown, status: number, timedOut: boolean): CommunityFeedFailureKind {
  if (timedOut) return "network";
  if (err instanceof TypeError) return "network";
  if (typeof err === "object" && err !== null && (err as { name?: unknown }).name === "AbortError") return "network";
  return classifyCommunityFeedParseError(status);
}

/** 무한 스크롤 관찰을 켤지 — 다음 쪽 실패 표시가 켜진 동안은 꺼서 실패 요청을 되풀이하지 않는다 */
export function communityFeedLoadMoreArmed(input: {
  hasMore: boolean;
  loadMoreFailed: boolean;
  loading: boolean;
  loadingMore: boolean;
}): boolean {
  return input.hasMore && !input.loadMoreFailed && !input.loading && !input.loadingMore;
}

/**
 * 첫 쪽 실패 표시 자리.
 * - `screen`: 글도 운영 글도 없음 → 단일 실패 화면.
 * - `compact`: 운영(상단 고정) 글만 보이고 피드 글이 없음 → 운영 글 아래 좁은 실패 칸(다시 시도 = 첫 쪽).
 *   예전엔 이때 실패 화면도 빈 화면 안내도 없어 운영 글만 남고 아무 표시가 없었다(재감사 결함 7).
 * - null: 피드 글이 보이거나 실패가 아님 → 표시 없음(띠만).
 */
export function communityFeedFailureSurface(input: {
  failed: boolean;
  noticeShown: boolean;
  postCount: number;
  operatorPostCount: number;
}): "screen" | "compact" | null {
  if (!input.failed || input.noticeShown || input.postCount > 0) return null;
  return input.operatorPostCount > 0 ? "compact" : "screen";
}

/** 목록 끝 표시 — 다음 쪽 실패면 「불러오지 못했어요」, 정말 끝이면 「모든 글을 불러왔어요」 */
export function communityFeedListEnd(input: {
  hasMore: boolean;
  loadMoreFailed: boolean;
  postCount: number;
}): "load_more_failed" | "all_loaded" | null {
  if (input.postCount <= 0) return null;
  if (input.loadMoreFailed) return "load_more_failed";
  if (!input.hasMore) return "all_loaded";
  return null;
}

/**
 * 피드 질의 식별자(viewer 제외) — 표시 행이 어느 질의 소유인지 판정한다.
 * 해시태그(`?tag=`)도 질의의 일부 — 빠지면 태그를 바꾼 뒤 실패할 때 이전(태그 없는) 글이 태그 결과처럼 남는다(§7-2).
 */
export function communityFeedContentKey(input: {
  sessionKey: string;
  category: string;
  neighborOnly: boolean;
  sort: string;
  tag: string;
}): string {
  return `${input.sessionKey}\u001f${input.category}\u001f${input.neighborOnly ? "1" : "0"}\u001f${input.sort}\u001f${input.tag}`;
}

/** 기기 저장본·RSC 시드는 태그 없는 질의만 — 태그 질의는 읽지도 쓰지도 않는다(§7-2) */
export function communityFeedUsesUntaggedCache(tag: string): boolean {
  return !tag;
}
