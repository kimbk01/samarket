/**
 * 사장님 화면 — 감면 카드·홈 띠·다음 수수료 일정의 표시 판단 (금액 계산 없음, 날짜·요율 고르기만).
 * 출처: `store_fee_relief_schedule` (lib/stores/fee-relief/fee-relief-contract.ts `FeeReliefSchedule`).
 * 감면 대상 = 그 기간에 조리를 시작한 주문 (부과 시각 · 게시 약관 제4조).
 *
 * 클라이언트·서버 공용 (서버 전용 모듈 import 금지).
 */
import {
  feeReliefAppliedPercent,
  type FeeReliefRef,
  type FeeReliefSchedule,
} from "@/lib/stores/fee-relief/fee-relief-contract";

/** 배달비 수입 부분 표기 — 화면 언어 문구로 (`fee_relief_fee_delivery_part`: 「배달비 5%」) */
export type FeeReliefDeliveryPart = (percent: number) => string;

type NormalFee = Pick<FeeReliefSchedule, "normalFeePercent" | "normalFixedFee" | "normalDeliveryFeePercent">;

/**
 * 수수료 표기 한 곳 (관리자 허브·사장님 카드·홈 띠·다음 일정 공용) — 「7%」, 「7% + ₱10」, 「₱10」, 「7% + 배달비 5%」.
 * 고정 수수료·배달비 수입이 있으면 늘 함께 적는다 (감면이 무엇까지 없애는지 화면마다 다르게 보이지 않게).
 */
export function feeReliefFeeLabel(
  percent: number | null,
  fixedFee: number | null,
  deliveryPercent?: number | null,
  deliveryPart?: FeeReliefDeliveryPart
): string | null {
  if (percent == null) return null;
  const fixed = fixedFee ?? 0;
  const parts: string[] = [];
  if (percent > 0 || (fixed <= 0 && !(deliveryPercent && deliveryPercent > 0))) parts.push(`${percent}%`);
  if (fixed > 0) parts.push(`₱${fixed}`);
  if (deliveryPercent && deliveryPercent > 0 && deliveryPart) parts.push(deliveryPart(deliveryPercent));
  // 문구 함수 없이 배달비만 있는 경우에도 빈 표기는 내지 않는다
  if (parts.length === 0) parts.push(`${percent}%`);
  return parts.join(" + ");
}

/** 감면이 적용된 뒤 수수료 표기 — 무료는 요율·고정액·배달비 수입 모두 0, 요율 인하는 요율만 바뀌고 나머지는 그대로 */
export function feeReliefAppliedFeeLabel(
  relief: Pick<FeeReliefRef, "kind" | "reliefFeePercent">,
  schedule: NormalFee,
  deliveryPart?: FeeReliefDeliveryPart
): string | null {
  const fixed = schedule.normalFixedFee ?? 0;
  const delivery = schedule.normalDeliveryFeePercent ?? 0;
  if (relief.kind === "free") return schedule.normalFeePercent === 0 && fixed > 0 && delivery <= 0 ? "₱0" : "0%";
  const applied = feeReliefAppliedPercent(relief.kind, relief.reliefFeePercent, schedule.normalFeePercent);
  return feeReliefFeeLabel(applied, fixed, delivery, deliveryPart);
}

/** 정상 수수료 표기 (감면 전) */
export function feeReliefNormalFeeLabel(schedule: NormalFee, deliveryPart?: FeeReliefDeliveryPart): string | null {
  return feeReliefFeeLabel(schedule.normalFeePercent, schedule.normalFixedFee, schedule.normalDeliveryFeePercent, deliveryPart);
}

/** 홈 띠는 감면 중이거나 이 기간 안에 시작할 때만 (설계 §4-2 F · 시안 F) */
export const FEE_RELIEF_BAND_LEAD_MS = 7 * 86_400_000;

/** 지금 감면이 실제로 끝나는 시각 — 규칙 끝, 또는 그 전에 다른 일정으로 바뀌는 첫 경계 (제외 끝) */
export function feeReliefCurrentUntil(schedule: FeeReliefSchedule): string | null {
  const cur = schedule.current;
  if (!cur) return null;
  const endMs = Date.parse(cur.endsAt);
  const next = schedule.upcoming.find((u) => Number.isFinite(Date.parse(u.from)) && Date.parse(u.from) > Date.parse(schedule.asOf || "0"));
  if (next && (!Number.isFinite(endMs) || Date.parse(next.from) < endMs)) return next.from;
  return cur.endsAt;
}

export type FeeReliefScheduleLine = {
  /** 이 구간 시작 (포함) */
  from: string;
  /** 이 구간 끝 (제외) — 마지막 「정상 요율로 돌아감」 구간은 null */
  until: string | null;
  relief: FeeReliefRef | null;
  /** 이 구간 적용 요율 (표시용) — 정상 요율을 모르면 null */
  appliedPercent: number | null;
  /** 이 구간 수수료 표기 (요율 + 고정액 · `feeReliefFeeLabel`) — 정상 요율을 모르면 null */
  appliedFee: string | null;
};

/** 「다음 수수료 일정」 줄 — 경계 목록을 구간으로 (relief null = 정상 요율로 돌아감) */
export function feeReliefScheduleLines(schedule: FeeReliefSchedule, deliveryPart?: FeeReliefDeliveryPart): FeeReliefScheduleLine[] {
  const ups = schedule.upcoming.filter((u) => Number.isFinite(Date.parse(u.from)));
  return ups.map((u, i) => {
    const nextFrom = ups[i + 1]?.from ?? null;
    let until: string | null = nextFrom;
    if (u.relief) {
      const end = u.relief.endsAt;
      if (!until || (Number.isFinite(Date.parse(end)) && Date.parse(end) < Date.parse(until))) until = end;
    }
    return {
      from: u.from,
      until: u.relief ? until : null,
      relief: u.relief,
      appliedPercent: u.relief
        ? feeReliefAppliedPercent(u.relief.kind, u.relief.reliefFeePercent, schedule.normalFeePercent)
        : schedule.normalFeePercent,
      appliedFee: u.relief ? feeReliefAppliedFeeLabel(u.relief, schedule, deliveryPart) : feeReliefNormalFeeLabel(schedule, deliveryPart),
    };
  });
}

/**
 * 감면이 실제로 수수료를 줄이는 매장인지 — 정상 요율·고정액·배달비 수입 요율이 모두 0 이면(업종 요율 없음) 감면은 아무것도 바꾸지 않는다.
 * 그때 「감면 중」·「0% → 0%」처럼 보이면 뜻이 틀리므로 감면 카드·띠를 숨긴다 (운영 실기 결함 1, 2026-11-30).
 * 정상 요율을 모르면(null) 감면 있음으로 본다.
 */
export function feeReliefHasEffect(schedule: NormalFee): boolean {
  if (schedule.normalFeePercent == null) return true;
  return schedule.normalFeePercent > 0 || (schedule.normalFixedFee ?? 0) > 0 || (schedule.normalDeliveryFeePercent ?? 0) > 0;
}

/** 정산 화면 맨 위 감면 카드 — 감면이 실제로 수수료를 줄이고, 지금 감면 중이거나 예정된 감면이 있을 때만 */
export function feeReliefCardVisible(schedule: FeeReliefSchedule | null | undefined): boolean {
  if (!schedule || !feeReliefHasEffect(schedule)) return false;
  return schedule.current != null || schedule.upcoming.some((u) => u.relief != null);
}

export type FeeReliefBand = {
  /** current = 지금 감면 중 · soon = 7일 안에 시작 */
  phase: "current" | "soon";
  relief: FeeReliefRef;
  /** 이 감면이 끝나는 시각 (제외 끝) — 표시는 끝 − 1초 */
  until: string;
  /** 시작 시각 (soon 일 때 표시) */
  from: string;
  appliedPercent: number | null;
  /** 감면 후 수수료 표기 (`feeReliefAppliedFeeLabel`) */
  appliedFee: string | null;
};

/** 홈 띠 — 지금 감면 중이면 그것, 아니면 7일 안에 시작하는 첫 감면, 없으면 null */
export function feeReliefBand(
  schedule: FeeReliefSchedule | null | undefined,
  now: Date = new Date(),
  deliveryPart?: FeeReliefDeliveryPart
): FeeReliefBand | null {
  if (!schedule || !feeReliefHasEffect(schedule)) return null;
  const cur = schedule.current;
  if (cur) {
    return {
      phase: "current",
      relief: cur,
      until: feeReliefCurrentUntil(schedule) ?? cur.endsAt,
      from: cur.startsAt,
      appliedPercent: feeReliefAppliedPercent(cur.kind, cur.reliefFeePercent, schedule.normalFeePercent),
      appliedFee: feeReliefAppliedFeeLabel(cur, schedule, deliveryPart),
    };
  }
  const lines = feeReliefScheduleLines(schedule, deliveryPart);
  const first = lines.find((l) => l.relief != null);
  if (!first || !first.relief) return null;
  const startMs = Date.parse(first.from);
  if (!(startMs - now.getTime() <= FEE_RELIEF_BAND_LEAD_MS)) return null;
  return {
    phase: "soon",
    relief: first.relief,
    until: first.until ?? first.relief.endsAt,
    from: first.from,
    appliedPercent: first.appliedPercent,
    appliedFee: first.appliedFee,
  };
}
