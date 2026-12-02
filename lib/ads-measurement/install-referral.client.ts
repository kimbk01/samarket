"use client";

import { getSupabaseClient } from "@/lib/supabase/client";
import { shouldReportInstallReferrer } from "@/lib/ads-measurement/install-source";
import {
  INSTALL_REFERRAL_ENDPOINT,
  INSTALL_REFERRAL_LINK_ENDPOINT,
  createInstallKey,
  isInstallKey,
} from "@/lib/ads-measurement/install-referral-contract";
import { adEventsBridge } from "@/lib/ads-measurement/signup-ad-event.client";

/**
 * 설치 출처 「첫 실행 때 저장」 — 설계 `docs/audit/install-referral-first-open-design-2026-12-02.md` (Owner 「권장안대로 구현」 2026-12-02).
 *
 * ① 네이티브 앱이면 첫 화면 뒤 한가할 때(최대 10초) 1회: 설치 키 만들기 → 앱 부품에서 리퍼러 읽기 → 서버에 보냄.
 *    일시 실패(연결 끊김 등)는 표시를 남기지 않아 다음 실행 때 다시 읽는다(기존 `shouldReportInstallReferrer` 기준).
 * ② 로그인 회원이 생기면 회원·기기당 1회 연결을 보낸다(약관 동의 전 포함 — Owner 결정 1).
 * 관측 전용: 어떤 실패도 앱 시작·로그인·가입을 막지 않는다. 앱 시작·통화·푸시 경로는 건드리지 않는다.
 */

const INSTALL_KEY_STORAGE = "dibay_install_key";
const SENT_STORAGE = "dibay_install_referral_sent";
const LINKED_PREFIX = "dibay_install_referral_linked:";
const IDLE_TIMEOUT_MS = 10_000;

function storageGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key: string, value: string): boolean {
  try {
    window.localStorage.setItem(key, value);
    return window.localStorage.getItem(key) === value;
  } catch {
    return false;
  }
}

/** 이 설치의 키 — 없으면 만든다. 저장이 안 되는 기기면 null(보내지 않음: 매번 새 설치로 잘못 셀 수 있어서) */
export function getOrCreateInstallKey(): string | null {
  const existing = storageGet(INSTALL_KEY_STORAGE);
  if (isInstallKey(existing)) return existing;
  const fresh = createInstallKey();
  return storageSet(INSTALL_KEY_STORAGE, fresh) ? fresh : null;
}

async function post(url: string, payload: unknown): Promise<boolean> {
  try {
    const res = await fetch(url, {
      method: "POST",
      body: JSON.stringify(payload),
      headers: { "content-type": "text/plain" },
      credentials: "same-origin",
      keepalive: true,
    });
    return res.status === 204 || res.ok;
  } catch {
    return false;
  }
}

let reportInFlight = false;

/** ① 첫 실행 기록 — 이미 보냈으면 아무것도 안 함. 보냈으면 true */
export async function reportInstallReferralIfDue(): Promise<boolean> {
  if (reportInFlight) return false;
  if (!adEventsBridge.available()) return false;
  const platform = adEventsBridge.platform();
  if (!platform) return false;
  if (storageGet(SENT_STORAGE) === "1") return false;
  const installKey = getOrCreateInstallKey();
  if (!installKey) return false;
  reportInFlight = true;
  try {
    let ref;
    try {
      ref = await adEventsBridge.readInstallReferrer();
    } catch {
      return false; // 구 앱 — 부품에 메서드 없음
    }
    if (!shouldReportInstallReferrer(ref)) return false; // 일시 실패 — 다음 실행 때 다시
    const ok = await post(INSTALL_REFERRAL_ENDPOINT, {
      install_key: installKey,
      platform,
      available: ref?.available === true,
      referrer: typeof ref?.referrer === "string" ? ref.referrer : "",
      referrer_click_ts: ref?.referrerClickTs ?? null,
      install_begin_ts: ref?.installBeginTs ?? null,
      app_version: await adEventsBridge.appVersionLabel(),
    });
    if (ok) storageSet(SENT_STORAGE, "1");
    return ok;
  } finally {
    reportInFlight = false;
  }
}

const linkedThisRun = new Set<string>();

/** ② 로그인 회원 연결 — 회원·기기당 1회. 첫 실행 기록을 보낸 뒤에만(연결할 행이 있어야 함). 보냈으면 true */
export async function linkInstallReferralIfDue(userId: string | null | undefined): Promise<boolean> {
  if (!userId || linkedThisRun.has(userId)) return false;
  if (!adEventsBridge.available()) return false;
  if (storageGet(SENT_STORAGE) !== "1") return false;
  if (storageGet(LINKED_PREFIX + userId) === "1") return false;
  const installKey = storageGet(INSTALL_KEY_STORAGE);
  if (!isInstallKey(installKey)) return false;
  linkedThisRun.add(userId);
  const ok = await post(INSTALL_REFERRAL_LINK_ENDPOINT, { install_key: installKey });
  if (ok) storageSet(LINKED_PREFIX + userId, "1");
  else linkedThisRun.delete(userId);
  return ok;
}

async function runOnce(): Promise<void> {
  await reportInstallReferralIfDue();
  const sb = getSupabaseClient();
  if (!sb) return;
  try {
    const { data } = await sb.auth.getSession(); // 네트워크 없음 — 저장된 세션만 읽는다
    await linkInstallReferralIfDue(data.session?.user?.id);
  } catch {
    /* 연결은 다음 로그인 때 */
  }
  try {
    sb.auth.onAuthStateChange((event, session) => {
      if (event !== "SIGNED_IN" || !session?.user?.id) return;
      const userId = session.user.id;
      // 로그인 처리와 겹치지 않게 다음 틱에 — 첫 실행 기록이 아직이면 먼저 보낸다
      setTimeout(() => {
        void reportInstallReferralIfDue()
          .then(() => linkInstallReferralIfDue(userId))
          .catch(() => undefined);
      }, 0);
    });
  } catch {
    /* 구독 실패는 무시 */
  }
}

let installed = false;

/** 루트(`AppBootProvider`) 모듈 로드 때 1회 설치 — 첫 화면 뒤 한가할 때 실행 */
export function installInstallReferral(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  if (!adEventsBridge.available()) return; // 브라우저·구 앱 — 아무것도 안 함
  const start = () => void runOnce().catch(() => undefined);
  const w = window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number };
  if (typeof w.requestIdleCallback === "function") w.requestIdleCallback(start, { timeout: IDLE_TIMEOUT_MS });
  else setTimeout(start, 3_000);
}

export function resetInstallReferralForTests(): void {
  installed = false;
  reportInFlight = false;
  linkedThisRun.clear();
}
