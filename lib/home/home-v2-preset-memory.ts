import { HOME_V2_PRESET_IDS, type HomeV2PresetId } from "@/lib/home/home-v2-hero-contract";

/**
 * 홈 v2 — 서버 시각으로 정한 꾸미기 묶음을 기기에 기억한다(첫 화면 뼈대용).
 * 기기 시계로 기간을 판정하지 않는다(설계 §2-1): 뼈대는 지난번 홈이 서버 시각으로 정한 묶음을 쓰고, 기억이 없으면 기본 묶음.
 */
const KEY = "dibay.home.v2.preset";

export function rememberHomeV2Preset(id: HomeV2PresetId): void {
  try {
    window.localStorage.setItem(KEY, id);
  } catch {
    /* 저장 못 해도 뼈대만 기본 묶음 */
  }
}

export function readRememberedHomeV2Preset(): HomeV2PresetId | null {
  if (typeof window === "undefined") return null;
  try {
    const v = window.localStorage.getItem(KEY);
    return (HOME_V2_PRESET_IDS as readonly string[]).includes(String(v)) ? (v as HomeV2PresetId) : null;
  } catch {
    return null;
  }
}
