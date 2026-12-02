import {
  SIGNUP_TERMS_TELEMETRY_ENDPOINT,
  SIGNUP_TERMS_TELEMETRY_SCHEMA_VERSION,
  type SignupTermsEventName,
  type SignupTermsScreenKind,
  type SignupTermsTelemetryEvent,
} from "@/lib/telemetry/signup-terms-telemetry-contract";

/**
 * 가입 약관 화면 흐름 → 서버 로그 (sendBeacon, 없으면 fetch keepalive).
 * 관측 전용: 어떤 실패도 가입 동작을 막지 않는다. 같은 화면(flowId)에서 같은 이벤트는 한 번만 보낸다(rejected 는 사유별 1번).
 */

type CapWindow = Window & { Capacitor?: { getPlatform?: () => string } };

function detectPlatform(): string {
  try {
    const w = (typeof window !== "undefined" ? window : undefined) as CapWindow | undefined;
    const p = w?.Capacitor?.getPlatform?.();
    if (p === "android" || p === "ios") return p;
  } catch {
    /* 웹으로 본다 */
  }
  return "web";
}

function randomFlowId(): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let out = "st_";
  for (let i = 0; i < 16; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

function transmit(event: SignupTermsTelemetryEvent): void {
  try {
    const body = JSON.stringify(event);
    const nav = typeof navigator !== "undefined" ? navigator : null;
    if (nav && typeof nav.sendBeacon === "function") {
      if (nav.sendBeacon(SIGNUP_TERMS_TELEMETRY_ENDPOINT, new Blob([body], { type: "text/plain" }))) return;
    }
    if (typeof fetch === "function") {
      void fetch(SIGNUP_TERMS_TELEMETRY_ENDPOINT, {
        method: "POST",
        body,
        keepalive: true,
        headers: { "content-type": "text/plain" },
      }).catch(() => undefined);
    }
  } catch {
    /* 관측 실패는 무시 */
  }
}

export type SignupTermsTracker = {
  note: (ev: SignupTermsEventName, code?: string | null) => void;
  /** 저장 완료 또는 가입 취소로 화면을 끝낸 뒤에는 「떠남」을 보내지 않는다. */
  hasEnded: () => boolean;
};

export function createSignupTermsTracker(kind: SignupTermsScreenKind, nowMs: () => number = () => Date.now()): SignupTermsTracker {
  const flowId = randomFlowId();
  const startedAt = nowMs();
  const platform = detectPlatform();
  const sent = new Set<string>();
  let ended = false;
  return {
    note(ev, code = null) {
      const key = ev === "rejected" ? `${ev}:${code ?? ""}` : ev;
      if (sent.has(key)) return;
      if (ended && ev === "leave") return;
      sent.add(key);
      if (ev === "saved" || ev === "exit_cancel" || ev === "leave") ended = true;
      transmit({
        v: SIGNUP_TERMS_TELEMETRY_SCHEMA_VERSION,
        flowId,
        ev,
        kind,
        code: code ?? null,
        elapsedMs: Math.max(0, nowMs() - startedAt),
        platform,
      });
    },
    hasEnded: () => ended,
  };
}
