/**
 * PTR 띠 광고 — 클라이언트 프리페치·디코드 캐시 (화면 표면별 1건).
 *
 * 불변조건
 * - PTR 엔진(store.run)은 이 모듈을 기다리지 않는다 — 광고 실패·지연이 새로고침을 막지 않음.
 * - 유휴 시간에 조회·디코드를 끝낸 광고만 노출(당김 중 네트워크 대기 없음).
 * - 노출 1회 = 새로고침 1사이클(exposureId). 노출 종료 후 빈도 억제 기록 → 캐시 무효화 → 다음 유휴에 재조회.
 */

import { ensureClientInstanceId } from "@/lib/auth/client-instance-id";
import {
  decidePlatformPopupIdentity,
  getOrCreatePlatformPopupAppSessionId,
} from "@/lib/platform-popup/popup-app-session";
import type { PtrRevealAd } from "@/lib/platform-popup/ptr-reveal-payload";
import { pickPtrBandForDevice } from "@/lib/platform-popup/ptr-reveal-contract";
import { notePromotionDeviceStateWrite } from "@/lib/platform-promotion-lifecycle/client-record-content-visit";
import { frequencyModeToDismissSuppressMode, isFrequencySuppressMode } from "@/lib/platform-popup/dismiss-ssot";
import {
  isPlatformPopupAdvertisingSurface,
  resolveDibaySurface,
} from "@/lib/platform-popup/resolve-dibay-surface";

export type { PtrRevealAd, PtrRevealBand } from "@/lib/platform-popup/ptr-reveal-payload";

/** 조회 결과 유효 시간 — 기간 시작·종료·승인 변경이 늦어도 이 시간 안에 반영 */
export const PTR_REVEAL_CACHE_TTL_MS = 5 * 60 * 1000;
/** 조회 타임아웃 — 넘으면 이번 사이클은 광고 없음 */
export const PTR_REVEAL_FETCH_TIMEOUT_MS = 4000;

export type PtrRevealDeviceVariant = "default" | "tablet";

/**
 * `variant` = 조회·디코드한 기기 변형(휴대폰/태블릿 띠). 화면 폭이 바뀌어 변형이 달라지면
 * 디코드 안 된 띠를 그리지 않도록 다시 조회한다 (광고 감사 R-6 · 계약 §3.6).
 */
type Entry =
  | { status: "loading"; at: number; variant: PtrRevealDeviceVariant }
  | { status: "ready"; at: number; ad: PtrRevealAd; variant: PtrRevealDeviceVariant }
  | { status: "none"; at: number; variant: PtrRevealDeviceVariant };

const entries = new Map<string, Entry>();
/**
 * `close_only`(매 노출 허용) — 팝업 호스트의 "닫은 뒤 화면을 바꾸기 전 재노출 금지" 와 같은 의미로,
 * 같은 화면(표면)에 머무는 동안 새로고침마다 반복 노출하지 않는다. 다른 표면으로 이동하면 해제.
 * DB 억제 행은 쓰지 않는다(팝업 CLOSE 와 동일하게 미래 노출을 막지 않음).
 */
const closeOnlyHeld = new Map<string, string>(); // surfaceKey → campaignId
/**
 * 빈도 억제 기록(POST)이 서버에 닿기 전 — 그 캠페인을 다시 보여 주지 않고, 기록이 끝난 뒤에만
 * 캐시를 비워 재조회한다 (광고 감사 R-5: 재조회가 억제 행보다 먼저 도착해 같은 광고가 다시 나오던 경합).
 */
const pendingSuppress = new Map<string, string>(); // surfaceKey → campaignId
/**
 * 재감사 R-5: 빈도 억제 기록이 실패(네트워크·5xx)한 캠페인 — 서버가 다시 내려줘도 이 앱 실행 동안은 보여 주지 않는다.
 * (이전: 실패해도 보류를 풀어 같은 광고가 바로 다시 나왔다.)
 */
const suppressFailedHeld = new Set<string>(); // campaignId
/**
 * 광고 감사 2026-12-01: 빈도 숨김 기록 중인 캠페인(화면 구분 없음) — 서버 숨김은 캠페인 단위인데 예전 보류·보관본은 화면 단위라,
 * 한 화면에서 닫은 띠가 미리 받아 둔 다른 화면에서 5분 동안 다시 나왔다.
 */
const pendingSuppressCampaigns = new Set<string>(); // campaignId
let lastSurfaceKey: string | null = null;
/** PT-01: 마지막으로 본 화면 경로 (앱 전체 호스트가 알려 준다 — PTR 없는 화면 이동도 잡는다) */
let lastRoutePath: string | null = null;
/** CX-06: 마지막으로 본 신원(회원 id 또는 `anon:{기기}`) — 팝업 호스트와 같은 판정 */
let identity: string | null = null;
const listeners = new Set<() => void>();
let version = 0;

function emit(): void {
  version += 1;
  for (const l of listeners) l();
}

export function subscribePtrRevealAds(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getPtrRevealAdsVersion(): number {
  return version;
}

/**
 * CX-06 (광고 표면 연동 · 2026-11-04): 계정이 바뀌거나 로그아웃하면 이전 계정의 PTR 캐시·close_only 보류·
 * 숨김 기록 보류를 모두 비운다 — 팝업 호스트와 같은 신원 판정(`decidePlatformPopupIdentity`).
 * 로그인 확인 중(authReady=false)은 판정하지 않는다(새로고침 직후 anon → 회원 오판 방지).
 * @returns 초기화했으면 true
 */
export function notePtrRevealIdentity(input: {
  authReady: boolean;
  userId: string | null;
  deviceKey: string;
}): boolean {
  const decision = decidePlatformPopupIdentity({ previous: identity, ...input });
  identity = decision.identity;
  if (!decision.changed) return false;
  entries.clear();
  // 계약 충돌 1 (Owner 「× 하면 하루 안 뜸」 · 2026-12-02): 같은 기기 손님 → 로그인은 닫은 띠 보류를 지우지 않는다
  // (숨김 저장이 실패·진행 중이면 보류만 막고 있다 — 지우면 같은 실행에서 다시 나옴). 회원 → 다른 회원·로그아웃만 지움(CX-06).
  if (decision.resetSessionCloses) {
    closeOnlyHeld.clear();
    pendingSuppress.clear();
    pendingSuppressCampaigns.clear();
    suppressFailedHeld.clear();
  }
  emit();
  return true;
}

/** 광고 대상 표면이 아니면 null (메신저·통화·결제·주문 핵심·관리자 외 미분류) */
export function ptrRevealSurfaceKey(pathname: string | null | undefined): string | null {
  const surface = resolveDibaySurface(pathname);
  // telRING 목록은 진입 팝업만(Owner 2026-12-01) — 당겨서 새로고침 띠 광고는 열지 않는다(메신저 요청 0 유지)
  if (surface === "TELRING") return null;
  return isPlatformPopupAdvertisingSurface(surface) ? surface : null;
}

/**
 * 광고 감사 PT-01 (2026-11-26): close_only 보류는 「지금 화면에 있는 동안만」(마스터 SSOT §4-1 · 어드민 안내 문구).
 * 예전에는 표면(HOME 등)이 바뀔 때만 풀려, /home → /mypage(PTR 없음) → /home 으로 돌아와도 계속 숨겨졌다.
 * 앱 전체에 항상 있는 팝업 호스트가 경로가 바뀔 때마다 이 함수를 부른다 → 다른 화면으로 가면 보류 해제.
 */
export function notePtrRevealRoute(pathname: string | null | undefined): void {
  const p = String(pathname ?? "").split("?")[0]!.replace(/\/+$/, "") || "/";
  if (lastRoutePath !== null && p !== lastRoutePath && closeOnlyHeld.size > 0) {
    closeOnlyHeld.clear();
    emit();
  }
  lastRoutePath = p;
}

/** 표면 이동 감지 — 다른 표면으로 가면 close_only 보류 해제 */
function noteSurface(key: string | null): void {
  if (key === lastSurfaceKey) return;
  lastSurfaceKey = key;
  for (const k of [...closeOnlyHeld.keys()]) if (k !== key) closeOnlyHeld.delete(k);
}

export function readPtrRevealAd(
  pathname: string | null | undefined,
  deviceVariant: PtrRevealDeviceVariant
): PtrRevealAd | null {
  const key = ptrRevealSurfaceKey(pathname);
  noteSurface(key);
  if (!key) return null;
  const e = entries.get(key);
  if (e?.status !== "ready") return null;
  if (e.variant !== deviceVariant) return null;
  if (closeOnlyHeld.get(key) === e.ad.campaignId) return null;
  if (pendingSuppress.get(key) === e.ad.campaignId) return null;
  if (pendingSuppressCampaigns.has(e.ad.campaignId)) return null;
  if (suppressFailedHeld.has(e.ad.campaignId)) return null;
  return e.ad;
}

/**
 * 팝업 재감사 E-7 과 같은 장치 — 이 표면에서 앱이 보류 중인 캠페인(같은 화면 close_only·숨김 기록 대기·
 * 숨김 기록 실패)을 조회에 같이 보내 서버가 빼고 다음 순위 띠를 고르게 한다.
 * (예전: 서버가 보류된 1위를 계속 내려주고 `readPtrRevealAd` 가 버려 다른 띠까지 안 나왔다.)
 */
export function listPtrRevealHeldCampaignIds(surfaceKey: string): string[] {
  const ids = [closeOnlyHeld.get(surfaceKey), pendingSuppress.get(surfaceKey), ...pendingSuppressCampaigns, ...suppressFailedHeld]
    .map((id) => String(id ?? "").trim())
    .filter(Boolean);
  return [...new Set(ids)].sort().slice(0, 50);
}

function decodeImage(url: string): Promise<boolean> {
  if (typeof Image === "undefined") return Promise.resolve(false);
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      if (typeof img.decode === "function") {
        img.decode().then(
          () => resolve(true),
          () => resolve(true)
        );
      } else resolve(true);
    };
    img.onerror = () => resolve(false);
    img.src = url;
  });
}

function scheduleIdle(fn: () => void): void {
  const w = typeof window !== "undefined" ? (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }) : null;
  if (w?.requestIdleCallback) w.requestIdleCallback(fn, { timeout: 2000 });
  else setTimeout(fn, 300);
}

/**
 * 유휴 시간에 조회 + 기기 변형(휴대폰/태블릿 띠)·로고 디코드. 이미 유효한 항목이 있으면 무동작.
 * `deviceVariant` 이미지가 없으면(태블릿인데 태블릿 띠 없음) 광고 없음으로 둔다.
 */
export function ensurePtrRevealAd(
  pathname: string | null | undefined,
  deviceVariant: PtrRevealDeviceVariant
): void {
  if (typeof window === "undefined") return;
  const key = ptrRevealSurfaceKey(pathname);
  noteSurface(key);
  if (!key) return;
  if (pendingSuppress.has(key)) return;
  const now = Date.now();
  const cur = entries.get(key);
  if (
    cur &&
    cur.variant === deviceVariant &&
    (cur.status === "loading" || now - cur.at < PTR_REVEAL_CACHE_TTL_MS)
  ) {
    return;
  }
  entries.set(key, { status: "loading", at: now, variant: deviceVariant });

  scheduleIdle(() => {
    void (async () => {
      let next: Entry = { status: "none", at: Date.now(), variant: deviceVariant };
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), PTR_REVEAL_FETCH_TIMEOUT_MS);
        const q = new URLSearchParams({
          pathname: String(pathname || "/"),
          sessionKey: getOrCreatePlatformPopupAppSessionId(),
          deviceKey: ensureClientInstanceId(),
        });
        const held = listPtrRevealHeldCampaignIds(key);
        if (held.length) q.set("exclude", held.join(","));
        const res = await fetch(`/api/platform-popup/ptr-reveal?${q.toString()}`, {
          credentials: "same-origin",
          signal: ctrl.signal,
        }).finally(() => clearTimeout(timer));
        const json = (await res.json().catch(() => null)) as { ad?: PtrRevealAd | null } | null;
        const ad = res.ok ? (json?.ad ?? null) : null;
        // v4 §3-7: 휴대폰 띠가 없으면 태블릿 띠(가운데 자르기) — 앱 렌더와 같은 판정
        const band = ad ? (pickPtrBandForDevice(ad.bands, deviceVariant)?.band ?? null) : null;
        if (ad && band && (await decodeImage(band.imageUrl))) {
          if (ad.bands.logo) await decodeImage(ad.bands.logo.imageUrl);
          next = { status: "ready", at: Date.now(), ad, variant: deviceVariant };
        }
      } catch {
        /* 광고 실패는 조용히 무광고 — 새로고침과 무관 */
      }
      // 그 사이 다른 변형으로 다시 조회를 시작했으면 이 결과는 버린다
      const latest = entries.get(key);
      if (latest && latest.status === "loading" && latest.variant !== deviceVariant) return;
      entries.set(key, next);
      emit();
    })();
  });
}

/**
 * 노출 종료(띠가 접힘) 또는 CTA 클릭 후 — 캠페인 빈도 정책으로 억제 기록, 캐시 무효화.
 * close_only 는 억제 행을 쓰지 않고, 같은 표면에 머무는 동안만 재노출을 보류한다(표면 이동 시 해제).
 */
export function finishPtrRevealExposure(pathname: string | null | undefined, ad: PtrRevealAd): void {
  const key = ptrRevealSurfaceKey(pathname);
  const mode = frequencyModeToDismissSuppressMode(ad.frequencyMode);
  if (!isFrequencySuppressMode(mode)) {
    if (key) {
      entries.delete(key);
      closeOnlyHeld.set(key, ad.campaignId);
      emit();
    }
    return;
  }
  // R-5: 억제 기록이 끝날 때까지 이 캠페인은 보류, 끝난 뒤 캐시를 비워 재조회
  // 광고 감사 2026-12-01: 보류·보관본 정리는 모든 화면에서(같은 캠페인) — 서버 숨김이 캠페인 단위라서
  const dropCampaignEntries = () => {
    for (const [k, e] of [...entries]) if (e.status === "ready" && e.ad.campaignId === ad.campaignId) entries.delete(k);
  };
  pendingSuppressCampaigns.add(ad.campaignId);
  dropCampaignEntries();
  if (key) pendingSuppress.set(key, ad.campaignId);
  emit();
  const release = () => {
    if (!pendingSuppressCampaigns.has(ad.campaignId)) return;
    pendingSuppressCampaigns.delete(ad.campaignId);
    if (key && pendingSuppress.get(key) === ad.campaignId) pendingSuppress.delete(key);
    if (key) entries.delete(key);
    dropCampaignEntries();
    emit();
  };
  try {
    /** 손님 → 회원 정리가 이 기록을 다음 로그인에 옮기도록 기기 기록 순번을 올린다 */
    notePromotionDeviceStateWrite();
    void fetch("/api/platform-popup/suppress", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        campaignId: ad.campaignId,
        mode,
        sessionKey: getOrCreatePlatformPopupAppSessionId(),
        deviceKey: ensureClientInstanceId(),
        durationSeconds: mode === "DURATION" ? ad.suppressionDurationSeconds : undefined,
        timezone: ad.timezone,
        // CAMPAIGN 숨김 = 본 띠(휴대폰 띠 소재 id) 기준 — 띠를 바꾸면 다시 노출
        campaignRevision:
          mode === "CAMPAIGN" ? ad.revision ?? (ad.bands.default ?? ad.bands.tablet)?.creativeId : undefined,
      }),
    })
      .then((res) => {
        if (!res.ok) suppressFailedHeld.add(ad.campaignId);
      })
      .catch(() => {
        suppressFailedHeld.add(ad.campaignId);
      })
      .finally(release);
  } catch {
    suppressFailedHeld.add(ad.campaignId);
    release();
  }
}

/** @internal vitest */
export function __resetPtrRevealAdsForTests(): void {
  entries.clear();
  closeOnlyHeld.clear();
  pendingSuppress.clear();
  pendingSuppressCampaigns.clear();
  suppressFailedHeld.clear();
  lastSurfaceKey = null;
  lastRoutePath = null;
  identity = null;
  listeners.clear();
  version = 0;
}

/** @internal vitest·미리보기 */
export function __setPtrRevealAdForTests(
  surfaceKey: string,
  ad: PtrRevealAd | null,
  variant: PtrRevealDeviceVariant = "default"
): void {
  entries.set(
    surfaceKey,
    ad ? { status: "ready", at: Date.now(), ad, variant } : { status: "none", at: Date.now(), variant }
  );
  emit();
}
