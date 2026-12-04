/**
 * 관리자 셸의 서버 시각 기준 — 재감사 v2 §6-8.
 *
 * 「이 틀이 열리기 전에 만들어진 행은 소리 없음」(감사 C-2)이 행의 서버 시각(created_at)과 PC 시각(Date.now)을 직접 비교해서,
 * 관리자 PC 시계가 서버보다 빠르면 처음 몇 초 들어온 새 건이 울리지 않았다. 첫 종 조회 응답의 서버 시각(observed_at)으로
 * PC 와 서버의 차이를 재고, 틀이 열린 시각을 서버 시각으로 바꿔 비교한다. 아직 모르면 막지 않는다(새 INSERT 는 새 행).
 */

/** 실시간 지연 여유 — 소리 엔진의 세션 시작 기준(HORIZON_GRACE_MS)과 같은 15초 */
export const SHELL_MOUNT_GRACE_MS = 15_000;

export function createAdminServerClock() {
  let offsetMs: number | null = null;
  return {
    /**
     * 종 조회 응답 1건 — 서버 시각과 요청 시작·끝(PC 시각). 처음 받은 값을 기준으로 쓴다(이후 값으로 흔들지 않음).
     * 요청 왕복의 가운데를 서버가 시각을 찍은 때로 본다.
     */
    observe(observedAtIso: unknown, startedAtMs: number, endedAtMs: number): void {
      if (offsetMs != null) return;
      if (typeof observedAtIso !== "string") return;
      const server = Date.parse(observedAtIso);
      if (!Number.isFinite(server)) return;
      offsetMs = server - (startedAtMs + endedAtMs) / 2;
    },
    /** PC 시각 → 서버 시각. 아직 모르면 null */
    toServer(clientMs: number): number | null {
      return offsetMs == null ? null : clientMs + offsetMs;
    },
    known(): boolean {
      return offsetMs != null;
    },
  };
}

export type AdminServerClock = ReturnType<typeof createAdminServerClock>;

/**
 * 감사 C-2 — 행 created_at 이 공통 틀이 열리기(여유 15초) 전이면 이미 있던 행 → 소리 없음.
 * mountedAtServerMs = 틀이 열린 시각(서버 시각). 모르면(null) 막지 않는다. 행 시각이 없어도 막지 않는다(INSERT = 새 행).
 */
export function isBeforeShellMount(createdAt: string | null | undefined, mountedAtServerMs: number | null): boolean {
  if (mountedAtServerMs == null) return false;
  if (typeof createdAt !== "string" || !createdAt.trim()) return false;
  const ms = Date.parse(createdAt);
  if (!Number.isFinite(ms)) return false;
  return ms < mountedAtServerMs - SHELL_MOUNT_GRACE_MS;
}
