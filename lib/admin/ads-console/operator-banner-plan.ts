/**
 * 운영 배너 조치 계획 — 순수 함수 (조치 API `dispatch-ads-console-action.ts` · 시험 공용 · 새 돈 계산 없음).
 *
 * - 홈 배너 일시중지·재개·종료: 홈 구성(`admin_settings.home_layout`) 배너 한 개의 숨김·보임·끝 시각만 바꾼 새 구성.
 *   저장은 기존 홈 구성 저장(PUT `/api/admin/home-layout` · 읽은 판 번호로만 · 다르면 409 로 멈춤).
 * - 이벤트 배너(상단) 일시중지·재개·종료: 배포 배너 채널의 켜기·설정만 바꾼 값.
 *   저장은 기존 이벤트 배포 저장(PUT `/api/admin/platform-events/[eventId]/distribution` · `onlyChannels: ["banner"]`).
 *   앱 노출 판정(`loadActiveEventHeroBanners`)은 켜짐·상태·이벤트 공개만 본다(설정 `endAt` 은 보지 않음) — 그래서 종료 = 끄기 + 끝 시각 기록.
 * - 수정 요청 사유: 저장 표에 수정 요청 상태가 없는 종류는 반려로 처리하고 사유 앞에 「수정 요청:」을 붙인다.
 */
import type { HomeBannerConfig, HomeLayoutConfig } from "@/lib/home/home-layout-contract";
import { translateBy } from "@/lib/i18n/translate-by";
import { ADMIN_REASON_MAX_LENGTH } from "@/lib/admin/operator-ux/admin-reason";

export type OperatorBannerControl = "pause" | "resume" | "end";

export function isOperatorBannerControl(v: unknown): v is OperatorBannerControl {
  return v === "pause" || v === "resume" || v === "end";
}

type PlanFail = { ok: false; error: string };

/** 홈 배너 한 개 조치 → 새 홈 구성 (다른 배너·다른 칸은 그대로) */
export function planHomeBannerControl(
  config: HomeLayoutConfig,
  bannerId: string,
  action: OperatorBannerControl,
  nowIso: string
): { ok: true; config: HomeLayoutConfig; before: HomeBannerConfig; after: HomeBannerConfig } | PlanFail {
  const idx = config.banners.findIndex((b) => b.id === bannerId);
  if (idx < 0) return { ok: false, error: "not_found" };
  const before = config.banners[idx]!;
  const nowMs = Date.parse(nowIso);
  const endMs = before.endsAt ? Date.parse(before.endsAt) : NaN;
  const ended = Number.isFinite(endMs) && endMs <= nowMs;
  let after: HomeBannerConfig;
  if (action === "pause") {
    if (ended) return { ok: false, error: "already_ended" };
    after = { ...before, visible: false };
  } else if (action === "resume") {
    if (ended) return { ok: false, error: "already_ended" };
    after = { ...before, visible: true };
  } else {
    if (ended) return { ok: false, error: "already_ended" };
    // 끝 시각 = 지금. 시작이 지금보다 뒤(노출 예약)면 저장 검사(끝 ≤ 시작 거부)를 통과하도록 시작을 비운다 — 상태는 끝 시각으로 종료.
    const startMs = before.startsAt ? Date.parse(before.startsAt) : NaN;
    after = {
      ...before,
      endsAt: nowIso,
      startsAt: Number.isFinite(startMs) && startMs >= nowMs ? "" : before.startsAt,
    };
  }
  const banners = config.banners.map((b, i) => (i === idx ? after : b));
  return { ok: true, config: { ...config, banners }, before, after };
}

/** 이벤트 배너(상단) 배포 배너 채널 조치 → 켜기·설정 */
export function planEventHeroControl(
  current: { enabled: boolean; config: Record<string, unknown> },
  action: OperatorBannerControl,
  nowIso: string
): { ok: true; enabled: boolean; config: Record<string, unknown> } | PlanFail {
  const endRaw = typeof current.config.endAt === "string" ? current.config.endAt : "";
  const endMs = endRaw ? Date.parse(endRaw) : NaN;
  const periodEnded = Number.isFinite(endMs) && endMs <= Date.parse(nowIso);
  if (action === "pause") {
    if (!current.enabled) return { ok: false, error: "already_paused" };
    return { ok: true, enabled: false, config: { ...current.config } };
  }
  if (action === "resume") {
    if (current.enabled) return { ok: false, error: "already_live" };
    // 끝 시각이 지난 배너를 다시 켜면 앱은 보이는데(앱 판정은 설정 끝 시각을 안 봄) 목록은 종료 — 이벤트 화면에서 기간부터 고친다
    if (periodEnded) return { ok: false, error: "event_banner_period_ended" };
    return { ok: true, enabled: true, config: { ...current.config } };
  }
  if (periodEnded && !current.enabled) return { ok: false, error: "already_ended" };
  return { ok: true, enabled: false, config: { ...current.config, endAt: nowIso } };
}

/** 수정 요청 사유 = 「수정 요청:」 + 운영자 사유 (사유 최대 길이 안) */
export function adsConsoleRequestChangesReason(reason: string, lang: string | null | undefined): string {
  const prefix = translateBy(lang === "en" ? "en" : "ko", "ads_console_request_changes_reason_prefix");
  const body = String(reason ?? "").trim();
  return `${prefix} ${body}`.slice(0, ADMIN_REASON_MAX_LENGTH);
}
