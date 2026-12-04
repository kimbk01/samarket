/**
 * 관리자 운영 알림음 재생기 — 감사 SD4·SD5·SD9 (docs/audit/admin-full-audit-2026-12-03.md §5-1).
 *
 * 회원 소리 엔진(`notification-sound-engine.ts`)은 그대로 둔다. 관리자만:
 * - 오디오 잠금은 AudioContext 하나로 푼다(소리 없음 — 잠금 해제 HARD LOCK 그대로: 알림 파일·음량 > 0 사용 안 함).
 *   pointerdown·touchend·keydown 마다 시도하고, 실제로 running 이 돼야 「풀림」으로 본다(실패하면 다음 입력에 다시 시도).
 * - 재생은 풀어 둔 같은 AudioContext 로(디코드해 둔 소리). 아직 디코드 전이면 HTMLAudio 로 내고 다음을 위해 디코드한다.
 * - 재생이 막히면 상태를 「막힘」으로 바꿔 셸이 「소리 허용」 띠를 보인다.
 * - 소리·음량·반복 횟수는 어드민 알림음 SSOT(`resolveNotificationSound`)를 읽기만 한다.
 * - 헤더 「알림음 끄기」(`admin-alarm-muted`)가 켜져 있으면 재생하지 않는다(마무리 R1 보완 — 판정을 거치지 않는 시험 소리 포함).
 */
import { resolveNotificationSound } from "@/lib/notifications/notification-sound-resolver";
import { isAdminAlarmMuted } from "@/lib/admin-ui-prefs";
import {
  isNotificationSoundSsotClientReady,
  waitForNotificationSoundSsotClientReady,
} from "@/lib/notifications/notification-sound-ssot-client-hydrate";

export type AdminSoundStatus = "unknown" | "ready" | "blocked";

const ADMIN_SOUND_LOG = "[admin-sound]";
const REPEAT_GAP_MS = 800;
const SSOT_READY_WAIT_MS = 3_000;
const PREWARM_SSOT_WAIT_MS = 15_000;

let ctx: AudioContext | null = null;
let status: AdminSoundStatus = "unknown";
const statusListeners = new Set<(s: AdminSoundStatus) => void>();
const buffers = new Map<string, AudioBuffer>();
const decoding = new Map<string, Promise<AudioBuffer | null>>();

function log(detail: Record<string, unknown>): void {
  console.info(`${ADMIN_SOUND_LOG} ${JSON.stringify(detail)}`);
}

function setStatus(next: AdminSoundStatus): void {
  if (status === next) return;
  status = next;
  for (const l of [...statusListeners]) l(next);
}

export function getAdminSoundStatus(): AdminSoundStatus {
  return status;
}

export function subscribeAdminSoundStatus(listener: (s: AdminSoundStatus) => void): () => void {
  statusListeners.add(listener);
  listener(status);
  return () => statusListeners.delete(listener);
}

function getCtx(): AudioContext | null {
  if (typeof window === "undefined") return null;
  try {
    const AC =
      window.AudioContext ||
      (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    if (!ctx || ctx.state === "closed") ctx = new AC();
    return ctx;
  } catch {
    return null;
  }
}

/** 셸이 처음 열릴 때 — 소리 없이 상태만 본다(브라우저가 이미 허용했으면 바로 「준비」, 아니면 「막힘」). */
export function probeAdminSoundStatus(): AdminSoundStatus {
  const c = getCtx();
  if (!c) {
    setStatus("unknown");
    return status;
  }
  setStatus(c.state === "running" ? "ready" : "blocked");
  return status;
}

/** 사용자 입력 때 소리 없이 잠금을 푼다. running 이 됐을 때만 「준비」. */
export async function unlockAdminSound(): Promise<boolean> {
  const c = getCtx();
  if (!c) return false;
  if (c.state !== "running") {
    try {
      await c.resume();
    } catch (err) {
      log({ stage: "unlock_failed", error: err instanceof Error ? err.message : String(err) });
    }
  }
  const ok = c.state === "running";
  log({ stage: "unlock", state: c.state });
  setStatus(ok ? "ready" : "blocked");
  return ok;
}

function decode(url: string): Promise<AudioBuffer | null> {
  const cached = buffers.get(url);
  if (cached) return Promise.resolve(cached);
  const inflight = decoding.get(url);
  if (inflight) return inflight;
  const c = getCtx();
  if (!c || typeof fetch !== "function") return Promise.resolve(null);
  const p = fetch(url)
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`http_${r.status}`))))
    .then((data) => c.decodeAudioData(data))
    .then((buf) => {
      buffers.set(url, buf);
      return buf;
    })
    .catch((err: unknown) => {
      log({ stage: "decode_failed", url, error: err instanceof Error ? err.message : String(err) });
      return null;
    })
    .finally(() => {
      decoding.delete(url);
    });
  decoding.set(url, p);
  return p;
}

function playBuffer(c: AudioContext, buf: AudioBuffer, volume: number): void {
  const src = c.createBufferSource();
  src.buffer = buf;
  const gain = c.createGain();
  gain.gain.value = Math.max(0, Math.min(1, volume));
  src.connect(gain);
  gain.connect(c.destination);
  src.start();
}

/** 소리가 났으면 true, 브라우저가 막았으면 false */
function playHtml(url: string, volume: number): Promise<boolean> {
  try {
    const a = new Audio(url);
    a.volume = Math.max(0, Math.min(1, volume));
    return a.play().then(
      () => {
        setStatus("ready");
        return true;
      },
      (err: unknown) => {
        log({ stage: "html_play_failed", url, error: err instanceof Error ? err.message : String(err) });
        setStatus("blocked");
        return false;
      }
    );
  } catch (err) {
    log({ stage: "html_play_throw", url, error: err instanceof Error ? err.message : String(err) });
    setStatus("blocked");
    return Promise.resolve(false);
  }
}

/** 소리가 났으면 true, 브라우저가 막았으면 false */
function playOnce(url: string, volume: number): Promise<boolean> {
  const c = getCtx();
  const buf = buffers.get(url);
  if (c && c.state === "running" && buf) {
    try {
      playBuffer(c, buf, volume);
      setStatus("ready");
      return Promise.resolve(true);
    } catch (err) {
      log({ stage: "buffer_play_failed", url, error: err instanceof Error ? err.message : String(err) });
    }
  }
  const played = playHtml(url, volume);
  void decode(url);
  return played;
}

/**
 * 관리자 운영 알림 1건 재생 (반복 1~5회). eventKey = 어드민 알림음 SSOT 키.
 * SSOT 를 아직 못 받았으면 최대 3초 기다리고(새 요청 없음), 그래도 없으면 재생하지 않는다(엉뚱한 기본음 금지).
 * 첫 재생을 브라우저가 막으면 "blocked" — 판정(`ingestAdminOpsSound`)이 「잠긴 채 알림을 놓침」으로 셸 띠·탭 제목에 알린다.
 */
export async function playAdminOpsSound(eventKey: string): Promise<"played" | "skipped" | "blocked"> {
  if (typeof window === "undefined") return "skipped";
  if (isAdminAlarmMuted()) {
    log({ stage: "skip", eventKey, reason: "muted_by_admin" });
    return "skipped";
  }
  if (!isNotificationSoundSsotClientReady()) {
    const ready = await waitForNotificationSoundSsotClientReady(SSOT_READY_WAIT_MS);
    if (!ready) {
      log({ stage: "skip", eventKey, reason: "ssot_not_ready" });
      return "skipped";
    }
  }
  const resolved = resolveNotificationSound(eventKey, { platform: "web" });
  if (!resolved.enabled || resolved.kind === "silent" || !resolved.webUrl) {
    log({ stage: "skip", eventKey, reason: resolved.webUrl ? "disabled" : "missing_webUrl" });
    return "skipped";
  }
  const url = resolved.webUrl;
  const repeats = Math.max(1, Math.min(5, resolved.repeatCount));
  log({ stage: "play", eventKey, url, volume: resolved.volume, repeats });
  const first = playOnce(url, resolved.volume);
  for (let i = 1; i < repeats; i++) {
    window.setTimeout(() => void playOnce(url, resolved.volume), i * REPEAT_GAP_MS);
  }
  return (await first) ? "played" : "blocked";
}

/**
 * 잠금이 풀린 뒤(셸이 「준비」를 받은 다음) 관리자 운영 소리 파일을 미리 디코드만 한다 — 소리를 내지 않는다.
 * 잠금 해제 함수 안에서 하지 않는다(HARD LOCK: 잠금 해제 = 알림 파일 사용 안 함).
 */
export async function prewarmAdminOpsSound(eventKey: string): Promise<void> {
  if (typeof window === "undefined") return;
  /** SSOT 첫 적용 전이면 기다린다(새 요청 없음) — 준비 전에 「준비」가 돼도 미리 디코드를 놓치지 않게(재감사 6) */
  if (!isNotificationSoundSsotClientReady() && !(await waitForNotificationSoundSsotClientReady(PREWARM_SSOT_WAIT_MS))) return;
  const resolved = resolveNotificationSound(eventKey, { platform: "web" });
  if (!resolved.enabled || resolved.kind === "silent" || !resolved.webUrl) return;
  void decode(resolved.webUrl);
}

/** 잠금 해제 + 시험 소리 1번 (재감사 2026-12-04 부터 막힘 띠는 쓰지 않음 — 띠 버튼은 `unlockAdminSound` 만). */
export async function enableAdminSoundWithTest(eventKey: string): Promise<boolean> {
  const ok = await unlockAdminSound();
  if (ok) await playAdminOpsSound(eventKey);
  return ok;
}

/** @internal vitest */
export function __resetAdminSoundPlayerForTests(): void {
  ctx = null;
  status = "unknown";
  statusListeners.clear();
  buffers.clear();
  decoding.clear();
}
