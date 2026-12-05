import type { DibayDeviceClassResult } from "@/lib/device/dibay-device-class";

/**
 * 어드민 「홈 디자인」 미리보기 iframe 판정 — 어드민 화면 안 iframe 으로 연 실제 홈만.
 *
 * - 표시는 iframe 이름(`window.name` = `dibay-home-preview:<기기>`)으로 한다. 앱이 열리면서 주소의 `?homePreview=1` 을
 *   지우므로(2026-12-05 운영 실측: iframe 주소가 `/home` 으로 바뀜 → 그 뒤 어드민 변경을 듣지 않음) 주소만으로는 안 된다.
 *   iframe 이름은 그 안에서 주소가 바뀌어도 남는다. 주소 인자는 이름이 없을 때의 예비.
 * - 최상위 창(iframe 밖)은 이름·주소와 상관없이 미리보기가 아니다.
 * - 메뉴 위치(하단 탭 / 왼쪽 세로 메뉴)는 창 폭이 아니라 기기 종류로 정하므로(FD4), Mac 에서 연 375 칸 미리보기도
 *   그대로 두면 「PC」로 판정돼 왼쪽 세로 메뉴가 나온다(Owner 2026-12-05 「휴대폰 미리보기 하단메뉴가 아닌데」).
 *   미리보기 iframe 안에서만 고른 기기 종류로 판정한다 — 앱(네이티브)·다른 화면은 영향 없음.
 */
export const DIBAY_HOME_PREVIEW_FRAME_PREFIX = "dibay-home-preview";
export const DIBAY_PREVIEW_DEVICE_QUERY = "previewDevice";
export type DibayPreviewDevice = "phone" | "tablet" | "pc";

const PREVIEW_DEVICE_CLASS: Record<DibayPreviewDevice, DibayDeviceClassResult> = {
  phone: { deviceClass: "PHONE_ANDROID", source: "unclassified_web_environment", reason: "admin_home_preview" },
  tablet: { deviceClass: "TABLET_ANDROID", source: "unclassified_web_environment", reason: "admin_home_preview" },
  pc: { deviceClass: "WEB_DESKTOP", source: "desktop_web_environment", reason: "admin_home_preview" },
};

function isPreviewDevice(v: string | null | undefined): v is DibayPreviewDevice {
  return v === "phone" || v === "tablet" || v === "pc";
}

/** 어드민이 iframe 에 붙이는 이름 */
export function dibayHomePreviewFrameName(device: DibayPreviewDevice): string {
  return `${DIBAY_HOME_PREVIEW_FRAME_PREFIX}:${device}`;
}

function isFramed(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

/** 미리보기 iframe 이면 `{ device }`(기기 모르면 null), 아니면 null */
export function readDibayHomePreviewFrame(): { device: DibayPreviewDevice | null } | null {
  if (typeof window === "undefined" || !isFramed()) return null;
  const name = typeof window.name === "string" ? window.name : "";
  if (name === DIBAY_HOME_PREVIEW_FRAME_PREFIX || name.startsWith(`${DIBAY_HOME_PREVIEW_FRAME_PREFIX}:`)) {
    const d = name.slice(DIBAY_HOME_PREVIEW_FRAME_PREFIX.length + 1);
    return { device: isPreviewDevice(d) ? d : null };
  }
  const q = new URLSearchParams(window.location.search);
  if (q.get("homePreview") !== "1") return null;
  const d = q.get(DIBAY_PREVIEW_DEVICE_QUERY);
  return { device: isPreviewDevice(d) ? d : null };
}

export function isDibayHomePreviewFrame(): boolean {
  return readDibayHomePreviewFrame() !== null;
}

/** 미리보기 iframe 안이면 고른 기기, 아니면 null */
export function readDibayPreviewDevice(): DibayPreviewDevice | null {
  return readDibayHomePreviewFrame()?.device ?? null;
}

export function dibayPreviewDeviceClass(device: DibayPreviewDevice): DibayDeviceClassResult {
  return PREVIEW_DEVICE_CLASS[device];
}
