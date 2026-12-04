import { RESTORE_ACCOUNT_GUEST } from "@/lib/lifecycle/restore-envelope";

/**
 * 계정별 화면 모양 기억(`createAccountShapeMemory`) 저장 키 — 단일 목록.
 * 로그아웃·계정 전환 정리(`clearEphemeralLocalStorage`)는 이 키들을 지우지 않고 **손님 칸만 남긴다**:
 * 계정 칸(키 = 사용자 id · 진행 중 거래/주문 여부 등)은 다음 사람이 읽을 수 없게 지우고, 개인 정보가 없는 손님 모양만 남겨
 * 로그아웃 직후 첫 화면 자리가 손님 화면과 같게 한다 (남은 위험 재감사 2회차 — 계정 id 가 로그아웃 뒤 남던 것 수정).
 */
export const ACCOUNT_SHAPE_MEMORY_STORAGE_KEYS = [
  "dibay:home-first-fold:v1",
  "dibay:mypage-first-fold:v2",
  /** 모임 홈 동네 모임 구역 모양(도시 이름 포함 — 손님 칸은 「전체 지역」이라 도시 없음) */
  "dibay:moim-home-first-fold:v1",
  /** DIPICK 모집 배너 주 버튼·고객센터 FAB 유형용 매장 상태(첫 매장 id 포함 — 손님 칸은 매장 없음) */
  "dibay:delivery-owner-entry:v1",
] as const;

/** 각 키의 저장 지도에서 손님 칸만 남긴다(없으면 키를 지운다). 실패는 키 삭제로 처리 — 계정 칸을 남기지 않는다. */
export function pruneAccountShapeMemoriesToGuest(storage: Storage): void {
  for (const key of ACCOUNT_SHAPE_MEMORY_STORAGE_KEYS) {
    try {
      const raw = storage.getItem(key);
      if (raw == null) continue;
      const map = JSON.parse(raw) as unknown;
      const guest =
        map && typeof map === "object" && !Array.isArray(map)
          ? (map as Record<string, unknown>)[RESTORE_ACCOUNT_GUEST]
          : undefined;
      if (guest && typeof guest === "object") storage.setItem(key, JSON.stringify({ [RESTORE_ACCOUNT_GUEST]: guest }));
      else storage.removeItem(key);
    } catch {
      try {
        storage.removeItem(key);
      } catch {
        /* ignore */
      }
    }
  }
}
