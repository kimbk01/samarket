/**
 * 발송 내역 숫자 — 알림 보내기 목록과 같은 회원 단위 계산(`memberOutcomes`)을 쓴다(서버 전용 계산 파일과 분리: 화면 묶음에 안 들어가게).
 */
import {
  memberOutcomes,
  type CampaignDeliveryLite,
} from "@/lib/admin/notification-campaigns/campaign-list-service";

export type HistoryStats = { received: number; read: number; push_ok: number };

/**
 * 회원 단위 숫자 — 알림 보내기 목록과 같은 계산(`memberOutcomes`). 여러 캠페인(이벤트 2건)의 발송 기록을 회원으로 합친다.
 * 받은 회원 = 알림함 도착 또는 푸시 도착 · 읽음 = 열어 봄(opened) · 푸시 도착 = 푸시 성공.
 */
export function historyStatsFromDeliveries(rows: readonly CampaignDeliveryLite[]): HistoryStats {
  const s: HistoryStats = { received: 0, read: 0, push_ok: 0 };
  for (const o of memberOutcomes(rows).values()) {
    if (o.inbox || o.pushOk) s.received += 1;
    if (o.opened) s.read += 1;
    if (o.pushOk) s.push_ok += 1;
  }
  return s;
}

