"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { ServiceBrandIcon } from "@/components/brand/ServiceBrandIcon";
import { DibayToast, type DibayToastTone } from "@/components/ui/dibay-overlay";
import { DIBAY_TOAST_MS } from "@/lib/ui/dibay-overlay-contract";
import { translate, type MessageKey } from "@/lib/i18n/messages";
import type { AppLanguageCode } from "@/lib/i18n/config";
import { resolveLocalizedAdminLabel } from "@/lib/i18n/resolve-localized-admin-label";
import type { MoimBoardDto, MoimCategoryDto } from "@/lib/moim/moim-api-types";
import type { MoimRole } from "@/lib/moim/moim-permission-contract";
import { moimCls } from "@/components/moim/moim-classes";
import { MoimEmptyStateFrame } from "@/components/moim/MoimListSkeleton";
import { LoadFailureState } from "@/components/net/LoadFailureState";

export { moimCls };

export function chipClass(on: boolean): string {
  return `${moimCls.chip} ${on ? moimCls.chipOn : moimCls.chipOff}`;
}

/**
 * 카테고리 이름 — 앱 언어의 어드민 등록 이름만 쓴다(다른 언어 이름으로 대신하지 않음 · `docs/i18n-ssot.md` §3 · R3 G-i18n-03).
 * 그 언어 이름이 비어 있으면 같은 언어의 공용 대체 키(`community_topic_label_fallback`).
 */
export function moimCategoryLabel(c: MoimCategoryDto | null | undefined, lang: AppLanguageCode): string {
  if (!c) return "";
  const localized = resolveLocalizedAdminLabel(lang, c.labelKo ?? "", c.labelEn).trim();
  return localized || translate(lang, "community_topic_label_fallback");
}

/** 카드·공개 페이지 표시 — 직접 주제가 있으면 주제, 없으면 카테고리 이름 (「기타」 글자는 고객에게 보이지 않게) */
export function moimTopicOrCategoryLabel(
  m: { topicLabel?: string | null; category: MoimCategoryDto | null | undefined },
  lang: AppLanguageCode
): string {
  const topic = (m.topicLabel ?? "").trim();
  return topic || moimCategoryLabel(m.category, lang);
}

export function moimRoleKey(role: MoimRole): MessageKey {
  return `moim_role_${role}` as MessageKey;
}

/** 게시판 이름 — 기본 게시판은 키, 사용자 게시판은 등록 이름 */
export function useMoimBoardLabel(): (b: Pick<MoimBoardDto, "kind" | "name"> | null | undefined) => string {
  const { t } = useI18n();
  return useCallback(
    (b) => {
      if (!b) return "";
      if (b.kind === "custom") return b.name ?? "";
      return t(`moim_board_${b.kind}` as MessageKey);
    },
    [t]
  );
}

/**
 * 역할 배지 — 모임 화면·운영 화면 공용 하나 (D-8): 모임장 = primary · 부모임장·운영진 = neutral · 멤버 = 없음. 모양 pill.
 */
export function MoimRoleBadge({ role }: { role: MoimRole | null | undefined }) {
  const { t } = useI18n();
  if (!role || role === "member") return null;
  return <span className={`${moimCls.badge} ${role === "host" ? moimCls.badgeGreen : moimCls.badgeGray}`}>{t(moimRoleKey(role))}</span>;
}

/** 사람 사진 — 모임별 프로필 사진만, 없으면 닉네임 첫 글자. 모임 화면·운영 화면 공용 하나 (R3 U-08) */
export function MoimAvatar({ url, name, size = 32 }: { url: string | null | undefined; name: string; size?: number }) {
  const style = { width: size, height: size, fontSize: Math.max(12, Math.round(size * 0.36)) };
  if (url) {
    // eslint-disable-next-line @next/next/no-img-element -- 모임 프로필 사진(외부 저장소 URL)
    return <img src={url} alt="" width={size} height={size} style={style} className="shrink-0 rounded-full bg-sam-surface-muted object-cover" />;
  }
  const initial = ([...(name || "").trim()][0] ?? "").toUpperCase();
  return (
    <span style={style} className="inline-grid shrink-0 place-items-center rounded-full bg-sam-primary-soft font-bold text-sam-primary" aria-hidden>
      {initial}
    </span>
  );
}

/** 모임 대표 사진 — 없으면 아이콘 */
export function MoimCover({ url, className }: { url: string | null | undefined; className: string }) {
  if (url) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt="" className={`${className} bg-sam-surface-muted object-cover`} />;
  }
  return (
    <span className={`${className} grid place-items-center bg-sam-primary-soft text-sam-primary`} aria-hidden>
      <ServiceBrandIcon brand="CREW" className="h-1/2 w-1/2 max-h-8 max-w-8" />
    </span>
  );
}

export { MoimListSkeleton } from "@/components/moim/MoimListSkeleton";

/**
 * 모임 화면 실패 문구 구분 (설계 `docs/audit/network-error-ui-ssot-audit-2026-12-05.md` §7-23).
 * - 일시 실패(문구 없음·알 수 없음·잠시 뒤·요청 많음) → 표준 실패 화면, 문구는 연결 판정이 고른다.
 * - 권한 없음 → 표준 실패 화면 `forbidden`(다시 시도 없음).
 * - 그 밖의 모임 서버 답(없는 모임·삭제·종료·차단·제한 등) → 연결 문제가 아니라 확정 답이므로 그 문구를 그대로 보인다.
 */
/**
 * 문자열 묶음으로 둔다 — `Set<MessageKey>` 는 문구 키 전체 유니언끼리 비교하느라 타입 검사기가 깊이 한계에 걸려 멈춘다
 * (2026-12-05 typecheck:build 「Map maximum size exceeded」 실측).
 */
const MOIM_TRANSIENT_ERROR_KEYS: ReadonlySet<string> = new Set<string>([
  "moim_screen_load_failed",
  "moim_err_moim_unknown",
  "moim_err_moim_rooms_unavailable",
  "moim_err_moim_rate_limited",
]);
/** 「모임 멤버만」(`moim_err_moim_not_member`)은 가입하면 풀리는 확정 답이라 그 문구 그대로(재감사 3차 낮음 3) */
const MOIM_FORBIDDEN_ERROR_KEYS: ReadonlySet<string> = new Set<string>(["moim_err_moim_forbidden"]);

export function resolveMoimErrorPresentation(messageKey: MessageKey | undefined): "load_failure" | "forbidden" | "message" {
  if (!messageKey || MOIM_TRANSIENT_ERROR_KEYS.has(messageKey)) return "load_failure";
  if (MOIM_FORBIDDEN_ERROR_KEYS.has(messageKey)) return "forbidden";
  return "message";
}

export function MoimErrorState({
  messageKey,
  onRetry,
  autoRetryOnReconnect = true,
}: {
  messageKey?: MessageKey;
  onRetry?: () => unknown;
  /** 목록 훅이 같은 다시 읽기를 이미 등록했으면 false (`use-moim-local-list`) */
  autoRetryOnReconnect?: boolean;
}) {
  const { t } = useI18n();
  const presentation = resolveMoimErrorPresentation(messageKey);
  if (presentation === "load_failure") {
    return <LoadFailureState onRetry={onRetry} testId="moim-load-failure" autoRetryOnReconnect={autoRetryOnReconnect} />;
  }
  if (presentation === "forbidden") {
    return <LoadFailureState reason="forbidden" testId="moim-load-failure" />;
  }
  return (
    <div className="flex flex-col items-center gap-3 px-4 py-10 text-center" data-testid="moim-error-message">
      <p className="text-[14px] text-sam-muted">{t(messageKey ?? "moim_screen_load_failed")}</p>
      {onRetry ? (
        <button type="button" className={`${moimCls.btnSecondary} ${moimCls.btnSm}`} onClick={() => void onRetry()}>
          {t("common_retry")}
        </button>
      ) : null}
    </div>
  );
}

export function MoimEmptyState({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return <MoimEmptyStateFrame action={action}>{children}</MoimEmptyStateFrame>;
}

/** 화면 하나에 토스트 1개 */
export function useMoimToast(): {
  show: (message: string, tone?: DibayToastTone) => void;
  node: ReactNode;
} {
  const [state, setState] = useState<{ message: string; tone: DibayToastTone } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );
  const show = useCallback((message: string, tone: DibayToastTone = "default") => {
    if (timer.current) clearTimeout(timer.current);
    setState({ message, tone });
    timer.current = setTimeout(() => setState(null), DIBAY_TOAST_MS);
  }, []);
  const node = state ? <DibayToast message={state.message} tone={state.tone} /> : null;
  return { show, node };
}

/** 공백을 자른 글자 수(코드 포인트 · 서버 char_length 와 같은 셈)가 [min, max] 안인가 (감사 B11 · 서버 검사와 같은 경계) */
export function moimTextWithin(value: string, min: number, max: number): boolean {
  const n = Array.from(value.trim()).length;
  return n >= Math.max(0, min) && n <= max;
}

/** 입력칸 아래 글자 수 안내 — 정보 수정 화면과 같은 문구 「{min}~{max}자 · 지금 {count}자」, 최소 미만이면 빨간 글씨 (감사 B11) */
export function MoimTextCount({ value, min, max }: { value: string; min: number; max: number }) {
  const { t, language } = useI18n();
  const n = Array.from(value.trim()).length;
  const short = n > 0 && n < min;
  return (
    <span className={`${moimCls.hint} ${short ? "text-sam-danger" : ""}`}>
      {t("moim_manage_info_length_hint", { min, max: max.toLocaleString(language), count: n })}
    </span>
  );
}

export function formatMoimCount(memberCount: number, capacity: number | null, t: (k: MessageKey, v?: Record<string, string | number>) => string): string {
  return capacity
    ? t("moim_screen_member_count_cap", { count: memberCount, cap: capacity })
    : t(memberCount === 1 ? "moim_screen_member_count_one" : "moim_screen_member_count", { count: memberCount });
}
