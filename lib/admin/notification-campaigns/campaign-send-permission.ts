

/** 실제 발송을 시작·재개하는 수명주기 작업 */
export const CAMPAIGN_SEND_CAUSING_ACTIONS: ReadonlySet<string> = new Set(["schedule", "resume"]);

export function isCampaignSendCausingAction(action: string | null | undefined): boolean {
  return typeof action === "string" && CAMPAIGN_SEND_CAUSING_ACTIONS.has(action);
}

/** 생성 요청이 실제 발송을 예약하는가 (초안·즉시 모드 = 초안으로 저장 → 발송은 `.../send`) */
export function isCampaignCreateSendCausing(input: { saveAsDraft: boolean; sendMode: string | null | undefined }): boolean {
  if (input.saveAsDraft) return false;
  return input.sendMode === "scheduled" || input.sendMode === "recurring";
}

/** 내용 수정이 대기 중인 실제 발송을 바꾸는가 (초안 수정은 아님) */
export function isCampaignEditSendAffecting(status: string | null | undefined): boolean {
  return status === "scheduled" || status === "paused" || status === "active";
}
