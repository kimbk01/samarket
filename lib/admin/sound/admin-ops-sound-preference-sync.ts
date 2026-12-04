/**
 * 관리자 「업무 알림 소리」(개인 설정) 변경을 같은 브라우저의 모든 관리자 탭에 전한다 — 재감사 v2 §6-3.
 *
 * 예전에는 같은 창 이벤트(`ADMIN_OPS_SOUND_PREFERENCE_CHANGED`)만 보내 다른 탭의 담당 탭은 끈 뒤에도 계속 울렸다.
 * 헤더 「알림음 끄기」(`admin-ui-prefs` storage 이벤트)와 같은 방식: 같은 창 이벤트 + localStorage 표시값(storage 이벤트) +
 * BroadcastChannel. 받은 탭은 저장값을 다시 읽는다(값은 DB 한 곳 — 여기는 「바뀜」 신호만).
 * 다른 기기는 이 신호가 닿지 않는다 — 그 기기가 설정을 다시 읽을 때 반영(확인 못 한 범위로 보고).
 */
import { getCurrentUser } from "@/lib/auth/get-current-user";
import {
  ADMIN_OPS_SOUND_PREFERENCE_CHANGED,
  invalidateAdminNotificationPreferencesFlight,
} from "@/lib/notifications/fetch-admin-notification-preferences-client";

export const ADMIN_OPS_SOUND_PREFERENCE_REV_KEY = "admin-ops-sound-preference-rev";
export const ADMIN_OPS_SOUND_PREFERENCE_CHANNEL = "samarket:admin-ops-sound-preference";

function openChannel(): BroadcastChannel | null {
  try {
    return typeof BroadcastChannel === "function" ? new BroadcastChannel(ADMIN_OPS_SOUND_PREFERENCE_CHANNEL) : null;
  } catch {
    return null;
  }
}

/** 설정을 저장한 탭이 부른다 — 이 탭(같은 창 이벤트)과 다른 탭(storage·BroadcastChannel) 모두 */
export function notifyAdminOpsSoundPreferenceChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(ADMIN_OPS_SOUND_PREFERENCE_CHANGED));
  const rev = `${Date.now()}:${Math.random().toString(16).slice(2)}`;
  try {
    localStorage.setItem(ADMIN_OPS_SOUND_PREFERENCE_REV_KEY, rev);
  } catch {
    /* 저장 못 해도 BroadcastChannel 로 간다 */
  }
  const bc = openChannel();
  try {
    bc?.postMessage({ v: 1, rev });
  } catch {
    /* ignore */
  } finally {
    try {
      bc?.close();
    } catch {
      /* ignore */
    }
  }
}

/** 설정이 바뀌면 부른다(같은 탭·다른 탭). 다른 탭 신호는 storage·채널 둘 다 올 수 있어 같은 rev 는 1번만. */
export function subscribeAdminOpsSoundPreferenceChanged(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  let lastRev = "";
  const fromOtherTab = (rev: string) => {
    if (rev && rev === lastRev) return;
    lastRev = rev;
    const uid = getCurrentUser()?.id?.trim() ?? "";
    if (uid) invalidateAdminNotificationPreferencesFlight(uid);
    listener();
  };
  const onLocal = () => listener();
  const onStorage = (e: StorageEvent) => {
    if (e.key !== ADMIN_OPS_SOUND_PREFERENCE_REV_KEY) return;
    fromOtherTab(String(e.newValue ?? ""));
  };
  const bc = openChannel();
  const onMessage = (ev: MessageEvent) => {
    const d = ev.data as { v?: number; rev?: unknown } | null;
    if (!d || d.v !== 1) return;
    fromOtherTab(typeof d.rev === "string" ? d.rev : "");
  };
  window.addEventListener(ADMIN_OPS_SOUND_PREFERENCE_CHANGED, onLocal);
  window.addEventListener("storage", onStorage);
  bc?.addEventListener("message", onMessage);
  return () => {
    window.removeEventListener(ADMIN_OPS_SOUND_PREFERENCE_CHANGED, onLocal);
    window.removeEventListener("storage", onStorage);
    bc?.removeEventListener("message", onMessage);
    try {
      bc?.close();
    } catch {
      /* ignore */
    }
  };
}
