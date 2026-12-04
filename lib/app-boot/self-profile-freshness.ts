"use client";

/**
 * 내 정보 신선도 계약 (2026-12-04 감사 — 어드민 닉네임 변경이 열린 앱에 안 나옴).
 *
 * 결함: 내 정보(`peekAppBootProfile`)는 앱 시작 때 1회 읽고, 다시 읽는 경우가 본인 수정·시작 실패 복구뿐이었다.
 *       `getMyProfile`·내정보 홈 등은 메모리 값이 있으면 네트워크를 타지 않으므로, 어드민·다른 기기에서 바꾼 내 정보는
 *       앱을 완전히 종료하기 전까지 반영되지 않았다(WebView 는 백그라운드에서도 살아 있음).
 * 계약: 서버에서 마지막으로 읽은 지 `SELF_PROFILE_FRESH_MS` 가 지난 상태로 ① 앱이 다시 보이거나 ② 내정보 홈에 들어오면
 *       캐시를 우회해 1회 다시 읽어 시작 프로필에 합친다. 화면에 보이는 칸이 바뀐 경우에만 `PROFILE_UPDATED_EVENT` 를 보낸다.
 * 요청: 5분에 최대 1회(진행 중이면 합류). 값이 같으면 화면 갱신 없음.
 */
import { getAppBootSnapshot, mergeAppBootProfileFull } from "@/lib/app-boot/app-boot-store";
import { fetchMeProfileFresh } from "@/lib/profile/fetch-me-profile-deduped";
import { dispatchProfileUpdated } from "@/lib/profile/profile-update-events";
import type { ProfileRow } from "@/lib/profile/types";

export const SELF_PROFILE_FRESH_MS = 5 * 60 * 1000;
/** 다시 읽기 실패(5xx·오프라인) 뒤 같은 요청을 다시 보내지 않는 간격 — 장애 때 요청 증폭 방지 (재감사 결함 3) */
export const SELF_PROFILE_RETRY_AFTER_FAIL_MS = 60 * 1000;

/** 화면(내정보·하단 아바타·인증 표시)에 보이는 내 정보 칸 */
export const SELF_PROFILE_VISIBLE_KEYS = [
  "nickname",
  "display_name",
  "avatar_url",
  "bio",
  "username",
  "dibay_id",
  "phone_verified",
  "phone_verification_status",
  "region_name",
  "member_status",
  "status",
] as const;

let lastServerReadAt: number | null = null;
let lastServerReadUserId: string | null = null;
let lastFailedAttemptAt: number | null = null;
let inflight: Promise<boolean> | null = null;

/** 서버에서 내 정보를 읽은 시점 기록 — 시작 프로필 확정(`setAppBootProfile`)과 이 모듈의 재조회가 부른다 */
export function markSelfProfileServerRead(userId: string | null | undefined, at: number = Date.now()): void {
  const id = String(userId ?? "").trim();
  if (!id) return;
  lastServerReadUserId = id;
  lastServerReadAt = at;
}

export function isSelfProfileStale(now: number = Date.now()): boolean {
  const snap = getAppBootSnapshot();
  const id = snap.profile?.id?.trim() ?? "";
  if (snap.status !== "ready" || !id) return false;
  if (lastFailedAttemptAt != null && now - lastFailedAttemptAt < SELF_PROFILE_RETRY_AFTER_FAIL_MS) return false;
  if (lastServerReadUserId !== id || lastServerReadAt == null) return true;
  return now - lastServerReadAt >= SELF_PROFILE_FRESH_MS;
}

export function selfProfileVisibleFieldsChanged(prev: Partial<ProfileRow>, next: Partial<ProfileRow>): boolean {
  const a = prev as Record<string, unknown>;
  const b = next as Record<string, unknown>;
  for (const k of SELF_PROFILE_VISIBLE_KEYS) {
    if (!(k in b)) continue;
    if ((a[k] ?? null) !== (b[k] ?? null)) return true;
  }
  return false;
}

/**
 * 오래됐으면 1회 다시 읽어 합친다. 반환: 화면에 보이는 칸이 바뀌었는가.
 * 비로그인·시작 미확정·다른 계정 응답은 아무것도 하지 않는다.
 */
export function refreshSelfProfileIfStale(source: string): Promise<boolean> {
  if (!isSelfProfileStale()) return Promise.resolve(false);
  if (inflight) return inflight;
  const run = (async () => {
    const before = getAppBootSnapshot().profile;
    const viewerId = before?.id?.trim() ?? "";
    if (!viewerId) return false;
    const fresh = await fetchMeProfileFresh(`self_profile_fresh:${source}`);
    if (!fresh?.id?.trim()) {
      lastFailedAttemptAt = Date.now();
      return false;
    }
    const now = getAppBootSnapshot().profile;
    if (fresh.id.trim() !== viewerId || now?.id?.trim() !== viewerId) return false;
    lastFailedAttemptAt = null;
    markSelfProfileServerRead(viewerId);
    const changed = selfProfileVisibleFieldsChanged(now, fresh);
    mergeAppBootProfileFull(fresh);
    if (changed) dispatchProfileUpdated();
    return changed;
  })().finally(() => {
    if (inflight === run) inflight = null;
  });
  inflight = run;
  return run;
}

let triggersBound = false;

/** 앱이 다시 보일 때 오래된 내 정보를 다시 읽는다(1회만 바인딩) */
export function ensureSelfProfileFreshnessTriggers(): void {
  if (triggersBound || typeof document === "undefined") return;
  triggersBound = true;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    void refreshSelfProfileIfStale("visible");
  });
}

export function __resetSelfProfileFreshnessForTest(): void {
  lastServerReadAt = null;
  lastServerReadUserId = null;
  lastFailedAttemptAt = null;
  inflight = null;
}
