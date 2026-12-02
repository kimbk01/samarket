/**
 * 마켓 › 거래 설정 하단 「저장」 하나 — 세 저장처를 차례로 저장 (재감사 v2 G-2).
 * 순서: 거래 상세·지역(`trade_detail_ops`, revision 409) → 구매 확정·평가(`ops_trade_policy`) → 상품 등록·채팅·반경(`app_settings`).
 * 바뀐 곳만 저장하고, 하나라도 실패하면 거기서 멈춘다(뒤 저장처는 건드리지 않음) — 화면은 실패한 곳과 저장된 곳을 보여 준다.
 * 클라이언트 안전(서버 모듈 없음).
 */
export type TradeSettingsSavePart = "detail" | "confirm" | "app";

export type TradeSettingsSaveStepResult = { ok: true } | { ok: false; conflict?: boolean; code?: string };

export type TradeSettingsSaveStep = {
  part: TradeSettingsSavePart;
  dirty: boolean;
  run: () => Promise<TradeSettingsSaveStepResult>;
};

export type TradeSettingsSaveOutcome = {
  saved: TradeSettingsSavePart[];
  failed: { part: TradeSettingsSavePart; conflict: boolean; code: string | null } | null;
};

export async function runTradeSettingsSaveSequence(steps: TradeSettingsSaveStep[]): Promise<TradeSettingsSaveOutcome> {
  const saved: TradeSettingsSavePart[] = [];
  for (const step of steps) {
    if (!step.dirty) continue;
    let r: TradeSettingsSaveStepResult;
    try {
      r = await step.run();
    } catch {
      r = { ok: false, code: "network_error" };
    }
    if (!r.ok) {
      return { saved, failed: { part: step.part, conflict: r.conflict === true, code: r.code ?? null } };
    }
    saved.push(step.part);
  }
  return { saved, failed: null };
}
