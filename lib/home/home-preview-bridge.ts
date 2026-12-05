import { DIBAY_PREVIEW_DEVICE_QUERY, type DibayPreviewDevice } from "@/lib/device/dibay-preview-device";

/**
 * 어드민 「홈 디자인」 미리보기 ↔ 실제 앱 홈 (설계 home-v2-redo §2-3 · Owner 「어드민 미리보기≠앱」 2026-12-05).
 * 미리보기 = 어드민 화면 안 iframe 으로 연 실제 `/home?homePreview=1`. 저장 전 값은 같은 출처 부모 창만 postMessage 로 보낸다.
 */
export const HOME_PREVIEW_QUERY = "homePreview";
export const HOME_PREVIEW_PATH = `/home?${HOME_PREVIEW_QUERY}=1`;
/** 미리보기 기기별 주소 — 기기 종류(하단 탭 / 세로 메뉴)는 iframe 안에서 이 값으로 판정 (`lib/device/dibay-preview-device.ts`) */
export function homePreviewPath(device: DibayPreviewDevice): string {
  return `${HOME_PREVIEW_PATH}&${DIBAY_PREVIEW_DEVICE_QUERY}=${device}`;
}
/** 부모 → 홈: `{ type, layout, preset }` (layout = 저장 전 home_layout, preset = 보고 있는 꾸미기 묶음) */
export const HOME_PREVIEW_MESSAGE = "dibay-home-preview";
/** 홈 → 부모: 받을 준비 됨(그때 지금 값을 다시 보냄) */
export const HOME_PREVIEW_READY_MESSAGE = "dibay-home-preview-ready";
