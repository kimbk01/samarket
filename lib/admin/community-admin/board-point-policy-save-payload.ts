import type { BoardPointPolicy } from "@/lib/types/point-policy";

/**
 * 정보 공유 포인트 정책 저장 본문 (2026-12-03 결함 — 주제 정책을 처음 저장하면 전체 공통 정책 행을 덮어씀).
 *
 * 주제 정책이 아직 없을 때 화면은 전체 공통 정책을 「기본값 틀」로 넘긴다. 예전에는 그 틀의 id·버전이
 * 그대로 실려 서버가 조건부 UPDATE 로 공통 정책 행을 주제 정책으로 바꿔 버렸다.
 * - 틀(fallback)이 같은 게시판(boardKey)의 행일 때만 그 id·updatedAt·policyVersion 을 쓴다 → 수정.
 * - 다른 게시판의 틀이면 값만 빌리고 id·버전은 비운다 → 새 정책 만들기(서버가 새 id).
 */
export function buildBoardPointPolicySavePayload(
  values: Partial<BoardPointPolicy>,
  fallback: BoardPointPolicy | null
): { policy: Partial<BoardPointPolicy>; expectedUpdatedAt: string | null } {
  const boardKey = String(values.boardKey ?? fallback?.boardKey ?? "general").toLowerCase();
  const sameRow = Boolean(fallback && String(fallback.boardKey ?? "").toLowerCase() === boardKey);
  const template: Partial<BoardPointPolicy> | null = fallback
    ? sameRow
      ? fallback
      : { ...fallback, id: undefined, updatedAt: undefined, policyVersion: undefined }
    : null;
  const id = sameRow
    ? values.id ?? fallback?.id
    : values.id && values.id !== fallback?.id
      ? values.id
      : undefined;
  const policy: Partial<BoardPointPolicy> = {
    ...template,
    ...values,
    boardKey,
    boardName: values.boardName ?? (sameRow ? fallback?.boardName : undefined) ?? boardKey,
    id,
  };
  if (!sameRow) {
    policy.updatedAt = undefined;
    policy.policyVersion = undefined;
  }
  /** 화면이 읽은 그 정책 행의 버전 — 같은 행을 고칠 때만 보낸다 (새 정책 만들기는 버전 없음) */
  const expectedUpdatedAt = sameRow && id && fallback?.id === id ? fallback?.updatedAt || null : null;
  return { policy, expectedUpdatedAt };
}
