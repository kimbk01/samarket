/**
 * 고객센터 담당자 표시 (어드민 감사 5단계 NS7) — client-safe 순수 함수.
 * 담당자 후보(`GET /api/admin/support/assignees` · support 권한 활성 관리자) 목록에서 이름을 찾는다. 없으면 null (화면이 기술 id 로 대체).
 */
export type SupportAssigneeCandidate = { id: string; name: string };

export function supportAssigneeDisplayName(
  candidates: readonly SupportAssigneeCandidate[],
  assigneeId: string | null | undefined
): string | null {
  const id = String(assigneeId ?? "").trim();
  if (!id) return null;
  return candidates.find((c) => c.id === id)?.name || null;
}
