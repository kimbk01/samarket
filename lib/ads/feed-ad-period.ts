/**
 * 피드 배너 기간 검사 — 등록·수정 공용 (2026-11-30 결함: 등록은 검사가 없어 종료를 비우면 끝나지 않는 광고가 됐다).
 * - 종료가 시작보다 같거나 앞서면 `invalid_period`.
 * - 바로 진행(`active`)으로 등록하는 관리자 직접 광고는 종료 필수 → `end_at_required`.
 */
export function feedAdCampaignPeriodError(input: {
  startAt?: string | null;
  endAt?: string | null;
  requireEnd?: boolean;
}): "invalid_period" | "end_at_required" | null {
  const startMs = input.startAt ? Date.parse(input.startAt) : NaN;
  const endMs = input.endAt ? Date.parse(input.endAt) : NaN;
  if (input.requireEnd && !Number.isFinite(endMs)) return "end_at_required";
  if (input.endAt && !Number.isFinite(endMs)) return "invalid_period";
  if (input.startAt && !Number.isFinite(startMs)) return "invalid_period";
  if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs <= startMs) return "invalid_period";
  return null;
}
