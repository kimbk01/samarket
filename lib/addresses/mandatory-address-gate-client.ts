/**
 * GET /api/me/mandatory-address-gate — single-flight + short TTL (shell gate dedupe).
 *
 * O7 (주소 감사 2026-12-06 §8): 캐시를 지우면 진행 중 요청도 버린다(세대 번호 + 요청 취소).
 * 예전에는 첫 주소 저장 직후 캐시를 지워도 저장 전에 시작한 요청의 답(「주소 등록 필요」)이 다시 캐시에 들어가 15초 동안 남았다.
 * 버려진 요청을 기다리던 호출은 새 세대 요청의 답을 받는다 — 저장 전 답은 누구에게도 전달·저장되지 않는다.
 * 요청에는 시간 제한이 있다 — 멈추면 실패로 끝나고(호출 측은 「모름」→ 막지 않음) 다음 확인이 새로 묻는다.
 */
import { runSingleFlight } from "@/lib/http/run-single-flight";
import { logShellFetchTrace } from "@/lib/dibay/shell-fetch-trace";

const GATE_FETCH_FLIGHT = "mandatory-address-gate:GET:/api/me/mandatory-address-gate";
const GATE_CLIENT_TTL_MS = 15_000;
export const MANDATORY_ADDRESS_GATE_FETCH_TIMEOUT_MS = 10_000;

let cached: { expiresAt: number; response: Response } | null = null;
/** 캐시를 지울 때마다 올린다 — 이전 세대 요청의 답은 버린다 */
let generation = 0;
let inflightAbort: AbortController | null = null;

export function peekMandatoryAddressGateCached(): Response | null {
  if (!cached || cached.expiresAt <= Date.now()) {
    if (cached) cached = null;
    return null;
  }
  return cached.response.clone();
}

export function invalidateMandatoryAddressGateClientCache(): void {
  cached = null;
  generation += 1;
  const ac = inflightAbort;
  inflightAbort = null;
  ac?.abort();
}

type MandatoryAddressGateJson = {
  ok?: boolean;
  authenticated?: boolean;
  needsBlock?: boolean;
};

/** 대표 주소 미등록 등으로 주소 게이트가 화면을 막는지 (알림 온보딩 등 다른 오버레이 지연용) */
export async function readMandatoryAddressGateNeedsBlock(): Promise<boolean> {
  try {
    const res = await fetchMandatoryAddressGateDeduped({
      component: "mandatory-address-gate-client",
      reason: "readMandatoryAddressGateNeedsBlock",
    });
    if (!res.ok) return false;
    const j = (await res.clone().json()) as MandatoryAddressGateJson;
    return j.ok === true && j.authenticated === true && j.needsBlock === true;
  } catch {
    return false;
  }
}

function runGateNetwork(gen: number, component: string, reason: string): Promise<Response> {
  /** 세대마다 다른 단일 비행 키 — 지운 뒤의 호출이 버린 요청에 합류하지 않게 */
  return runSingleFlight(`${GATE_FETCH_FLIGHT}#${gen}`, async () => {
    logShellFetchTrace({
      api: "/api/me/mandatory-address-gate",
      component,
      reason: `${reason}_network`,
    });
    const ac = new AbortController();
    inflightAbort = ac;
    const timer = globalThis.setTimeout(() => ac.abort(), MANDATORY_ADDRESS_GATE_FETCH_TIMEOUT_MS);
    try {
      return await fetch("/api/me/mandatory-address-gate", {
        credentials: "include",
        cache: "no-store",
        signal: ac.signal,
      });
    } finally {
      globalThis.clearTimeout(timer);
      if (inflightAbort === ac) inflightAbort = null;
    }
  });
}

export function fetchMandatoryAddressGateDeduped(opts?: {
  component?: string;
  reason?: string;
  bypassCache?: boolean;
}): Promise<Response> {
  const component = opts?.component ?? "mandatory-address-gate-client";
  const reason = opts?.reason ?? "fetchMandatoryAddressGateDeduped";

  if (!opts?.bypassCache) {
    const hit = peekMandatoryAddressGateCached();
    if (hit) {
      logShellFetchTrace({
        api: "/api/me/mandatory-address-gate",
        component,
        reason: `${reason}_memory_hit`,
      });
      return Promise.resolve(hit);
    }
  }

  const gen = generation;
  return runGateNetwork(gen, component, reason).then(
    (res) => {
      /** 기다리는 사이 캐시가 지워짐 — 이 답은 저장 전 것일 수 있으니 버리고 새 세대로 다시 묻는다 */
      if (gen !== generation) return fetchMandatoryAddressGateDeduped({ ...opts, bypassCache: true });
      if (res.ok) {
        cached = { expiresAt: Date.now() + GATE_CLIENT_TTL_MS, response: res.clone() };
      } else {
        cached = null;
      }
      return res;
    },
    (err: unknown) => {
      /** 지우기 때문에 취소된 요청 — 새 세대로 다시 묻는다. 시간 초과·네트워크 실패는 그대로 실패(호출 측 「모름」) */
      if (gen !== generation) return fetchMandatoryAddressGateDeduped({ ...opts, bypassCache: true });
      throw err;
    },
  );
}
