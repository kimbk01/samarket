"use client";

import { AtSign, Check, ChevronRight, Phone } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { useMypageProfileSheetsOptional } from "@/components/mypage/profile-settings/mypage-profile-sheets-context";
import { buildMypageAddressesHref } from "@/lib/addresses/mypage-addresses-return-to";
import { buildPhoneVerificationHref } from "@/lib/auth/client-access-flow";
import { MYPAGE_REQUIRED_DIBAY_ID_HREF } from "@/lib/mypage/mypage-profile-routes";
import type { MypageHomeProjection } from "@/lib/mypage/mypage-home-store";
import {
  resolveMypageRequiredInfoRows,
  type MypageRequiredInfoResult,
  type MypageRequiredRow,
  type MypageRequiredRowKey,
  type MypageRequiredRowTone,
} from "@/lib/mypage/mypage-home-required-items";
import type { MessageKey } from "@/lib/i18n/messages";
import { MYPAGE_HOME_CARD_CLASS } from "@/lib/ui/mypage-home-styles";
import { AddressKindHeadPin } from "@/components/addresses/AddressKindHeadPin";
import { HUB_SKELETON_BLOCK } from "@/components/layout/hub-skeleton-parts";
import {
  mypageFirstFoldMemory,
  patchMypageFirstFoldShape,
  requiredRowsToShape,
} from "@/lib/mypage/mypage-first-fold-memory";

/**
 * 상태 → 색 (real-screen-redesign §11 표). 빨강 글자는 연한 배경 위 대비 4.5:1 이상이 되도록
 * 토큰을 이 카드 안에서만 어둡게 섞는다(전역 토큰 불변). 주황(진행 중·변경 필요)은 토큰을 섞으면 갈색이 되어
 * 연주황 배지 + 진한 주황 글자 고정색을 쓴다(Production 점검 F1). 다크 모드는 원 토큰(이미 밝은 색).
 * 대비 계산 테스트: `lib/mypage/__tests__/mypage-required-info-contrast.test.ts`.
 */
export const MYPAGE_REQUIRED_TONE_CLASS: Record<
  MypageRequiredRowTone,
  { row: string; value: string; badge: string }
> = {
  missing: {
    row: "bg-sam-danger-soft",
    value: "text-[color-mix(in_srgb,var(--sam-danger)_78%,#000)]",
    badge:
      "border-transparent bg-[color-mix(in_srgb,var(--sam-danger)_78%,#000)] text-white",
  },
  progress: {
    row: "",
    value: "text-sam-muted",
    badge:
      "border-[#F2A65A] bg-transparent text-[#8A3B00]",
  },
  complete: {
    row: "",
    value: "text-sam-muted",
    badge: "border-transparent bg-sam-primary text-sam-on-primary",
  },
  action: {
    row: "bg-sam-warning-soft",
    value: "text-[#8A3B00]",
    badge: "border-[#F2A65A] bg-[#FFE3C2] text-[#8A3B00]",
  },
  error: {
    row: "",
    value: "text-sam-muted",
    badge: "border-sam-border bg-transparent text-sam-muted",
  },
};

const ROW_TITLE_KEY: Record<MypageRequiredRowKey, MessageKey> = {
  handle: "mypage_req_row_handle",
  phone: "mypage_req_row_phone",
  address: "mypage_req_row_address",
};

/** 행 높이 고정 — 스켈레톤과 실제 행이 같은 높이(전환 시 흔들림 0) */
const ROW_HEIGHT_CLASS = "min-h-[68px]";

function RowIcon({ rowKey }: { rowKey: MypageRequiredRowKey }) {
  if (rowKey === "address") {
    // 주소 플랫폼 HARD LOCK — 현재 주소 표면은 초록 지도 핀(AddressKindHeadPin)
    return <AddressKindHeadPin kind="master" className="h-5 w-5 shrink-0 justify-center" />;
  }
  const Icon = rowKey === "handle" ? AtSign : Phone;
  return <Icon className="h-5 w-5 shrink-0 text-sam-muted" strokeWidth={2} aria-hidden />;
}

function RequiredRow({
  row,
  first,
  onActivate,
  onRetry,
}: {
  row: MypageRequiredRow;
  first: boolean;
  onActivate: (key: MypageRequiredRowKey) => void;
  onRetry?: () => void;
}) {
  const { t } = useI18n();
  const tone = MYPAGE_REQUIRED_TONE_CLASS[row.tone];
  const valueText = row.value == null ? null : "text" in row.value ? row.value.text : t(row.value.key);
  const mono = row.value != null && "text" in row.value && row.key !== "address";
  const retry = row.action === "retry";
  const disabled = retry && !onRetry;
  const activate = () => (retry ? onRetry?.() : onActivate(row.key));
  /** 완료 행 = 오른쪽 글자 버튼(변경 ›) · 미완료·오류 행 = 아래 전체 폭 문장형 버튼 (글자 자르지 않음) */
  const inlineCta = row.tone === "complete";
  return (
    <li
      data-testid={`mypage-account-row-${row.key}`}
      data-state={row.state}
      data-tone={row.tone}
      className={first ? "" : "border-t border-sam-border-soft"}
    >
      <button
        type="button"
        disabled={disabled}
        onClick={activate}
        className={`flex ${ROW_HEIGHT_CLASS} w-full items-start gap-3 px-4 py-3 text-left active:bg-sam-pressed-surface md:px-5 ${tone.row}`}
      >
        <span className="mt-0.5">
          <RowIcon rowKey={row.key} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span className="break-words text-[14px] font-semibold text-sam-fg">{t(ROW_TITLE_KEY[row.key])}</span>
            <span
              className={`inline-flex shrink-0 items-center gap-0.5 rounded-ui-rect border px-1.5 py-0.5 text-[11px] font-semibold leading-none ${tone.badge}`}
              data-testid={`mypage-account-badge-${row.key}`}
            >
              {row.tone === "complete" ? <Check className="h-3 w-3" strokeWidth={3} aria-hidden /> : null}
              {t(row.badgeKey)}
            </span>
          </span>
          {valueText || row.subKey ? (
            <span className="line-clamp-2 break-words text-[13px] leading-snug">
              {valueText ? (
                <span className={`${mono ? "tabular-nums" : ""} ${tone.value}`}>{valueText}</span>
              ) : null}
              {row.subKey ? (
                <span className="text-[12px] text-sam-muted">
                  {valueText ? " · " : ""}
                  {t(row.subKey)}
                </span>
              ) : null}
            </span>
          ) : null}
        </span>
        {inlineCta && row.ctaKey ? (
          <span
            className="mt-0.5 inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap text-[13px] font-semibold text-sam-muted"
            data-testid={`mypage-account-cta-${row.key}`}
          >
            {t(row.ctaKey)}
            <ChevronRight className="h-4 w-4" aria-hidden />
          </span>
        ) : null}
      </button>
      {!inlineCta && row.ctaKey ? (
        <div className={`px-4 pb-3 md:px-5 ${tone.row}`}>
          <button
            type="button"
            disabled={disabled}
            onClick={activate}
            data-testid={`mypage-account-cta-${row.key}`}
            className={`sam-btn w-full whitespace-normal ${
              row.ctaVariant === "primary" ? "sam-btn--primary" : "sam-btn--secondary"
            }`}
          >
            {t(row.ctaKey)}
          </button>
        </div>
      ) : null}
    </li>
  );
}

const REQUIRED_ROW_KEYS: readonly MypageRequiredRowKey[] = ["handle", "phone", "address"];

/**
 * 상태 확정 전 — 3행 정지 그림 (제목은 실제 글자, 값·배지 자리는 회색 막대 · 깜빡임 없음 — 감사 C5·M1).
 * 이 계정이 지난번 홈에서 본 행 모양(색·아래 버튼·높이)을 기억하면 그대로 그린다(감사 M3 · `mypageFirstFoldMemory`) —
 * 없으면 68px 행. 하단 탭 뼈대·`loading.tsx`·내정보 화면 대기가 모두 이 그림이다.
 */
function RequiredRowsSkeleton() {
  const { t } = useI18n();
  const remembered = mypageFirstFoldMemory.useShape()?.required ?? null;
  return (
    <ul aria-busy="true" data-testid="mypage-account-rows-skeleton">
      {REQUIRED_ROW_KEYS.map((key, i) => {
        const shape = remembered?.[i] ?? null;
        const toneRow = shape ? MYPAGE_REQUIRED_TONE_CLASS[shape.tone].row : "";
        return (
          <li
            key={key}
            className={`overflow-hidden ${i === 0 ? "" : "border-t border-sam-border-soft"}`}
            style={shape ? { height: shape.px } : undefined}
          >
            <div className={`flex ${ROW_HEIGHT_CLASS} items-center gap-3 px-4 py-2.5 md:px-5 ${toneRow}`}>
              <RowIcon rowKey={key} />
              <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                <span className="text-[14px] font-semibold text-sam-fg">{t(ROW_TITLE_KEY[key])}</span>
                <span className={`block h-3 w-24 ${HUB_SKELETON_BLOCK}`} />
              </span>
              <span className={`block h-7 w-14 ${HUB_SKELETON_BLOCK}`} />
            </div>
            {shape?.cta ? (
              <div className={`px-4 pb-3 md:px-5 ${toneRow}`}>
                <span className={`block min-h-[length:var(--sam-button-min-height)] w-full ${HUB_SKELETON_BLOCK}`} />
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * 필수 정보 3행 본문 — 홈·계정(S03) 공용. 루트 testid `mypage-account-control-card`.
 * 행 전체 탭 = CTA 와 같은 곳. 오류 행은 [다시 시도].
 */
export function MypageRequiredInfoRowsCard({
  result,
  onActivate,
  onRetry,
  showTitle = true,
  recordFirstFold = false,
}: {
  result: MypageRequiredInfoResult;
  onActivate: (key: MypageRequiredRowKey) => void;
  onRetry?: () => void;
  showTitle?: boolean;
  /** 내정보 홈만 — 확정된 행 모양·높이를 다음 첫 그림용으로 남긴다(계정 화면은 폭이 달라 남기지 않음) */
  recordFirstFold?: boolean;
}) {
  const { t } = useI18n();
  const anyError = result.settled && result.rows.some((r) => r.tone === "error");
  const total = 3;
  const doneCount = result.settled ? result.rows.filter((r) => r.tone === "complete").length : 0;
  const listRef = useRef<HTMLUListElement | null>(null);
  const settledRows = result.settled && !anyError ? result.rows : null;
  useLayoutEffect(() => {
    if (!recordFirstFold || !settledRows) return;
    const lis = listRef.current ? Array.from(listRef.current.children) : [];
    const shape = requiredRowsToShape(
      settledRows,
      lis.map((li) => li.getBoundingClientRect().height),
    );
    if (shape) patchMypageFirstFoldShape({ required: shape });
  }, [recordFirstFold, settledRows]);
  return (
    <section
      className={`${MYPAGE_HOME_CARD_CLASS} w-full self-start`}
      data-testid="mypage-account-control-card"
      data-state={!result.settled ? "loading" : anyError ? "error" : "ready"}
      aria-label={t("mypage_req_card_title")}
    >
      {showTitle ? (
        <div className="px-4 pb-1 pt-3 md:px-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[15px] font-bold text-sam-fg">{t("mypage_req_card_title")}</h2>
            {result.settled && !anyError ? (
              <span
                className={`text-[12px] font-bold ${doneCount === total ? "text-sam-primary" : "text-[#8A3B00]"}`}
                data-testid="mypage-account-progress"
              >
                {doneCount === total ? t("mypage_req_all_done") : t("mypage_req_progress", { done: doneCount, total })}
              </span>
            ) : null}
          </div>
          {/* 진행 막대 자리는 확정 전에도 둔다 — 값이 오며 제목 칸이 14px 커지지 않게(감사 M3). 오류면 빈 자리 */}
          <div
            className={`mt-2 h-1.5 overflow-hidden rounded-full bg-sam-border-soft ${anyError ? "invisible" : ""}`}
            aria-hidden
          >
            {result.settled && !anyError ? (
              <div
                className="h-full rounded-full bg-sam-primary transition-[width] duration-300"
                style={{ width: `${Math.round((doneCount / total) * 100)}%` }}
              />
            ) : null}
          </div>
        </div>
      ) : null}
      {result.settled ? (
        <ul ref={listRef}>
          {result.rows.map((row, i) => (
            <RequiredRow key={row.key} row={row} first={i === 0} onActivate={onActivate} onRetry={onRetry} />
          ))}
        </ul>
      ) : (
        <RequiredRowsSkeleton />
      )}
    </section>
  );
}

/** 「인증 진행 중」 행이 있을 때만 30초마다 현재 시각 갱신 → TTL 지나면 「인증 만료」로 바뀜 */
export function useRequiredInfoNowMs(hasPending: boolean): number {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!hasPending) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [hasPending]);
  return nowMs;
}

/**
 * 필수 정보 3행 이동 — 시트 Provider(내정보 홈)가 있으면 시트, 없으면(계정 S03) 같은 내용의 화면.
 * 주소는 항상 `/mypage/addresses` (주소 플랫폼 HARD LOCK).
 */
export function useRequiredInfoActivate(returnTo: string): (key: MypageRequiredRowKey) => void {
  const router = useRouter();
  const sheets = useMypageProfileSheetsOptional();
  return (key) => {
    if (key === "address") {
      router.push(buildMypageAddressesHref(returnTo));
      return;
    }
    if (sheets) {
      sheets.openSheet(key === "handle" ? "dibay-id" : "phone");
      return;
    }
    router.push(key === "handle" ? MYPAGE_REQUIRED_DIBAY_ID_HREF : buildPhoneVerificationHref());
  };
}

/** 필수 정보 3행 판정 — 홈 카드·분류 카드 숫자(남은 개수)가 같은 결과를 쓴다 */
export function useMypageRequiredInfoResult(
  projection: MypageHomeProjection | null,
  loadFailed: boolean,
): MypageRequiredInfoResult {
  const profile = projection?.profile ?? null;
  const pendingPhone = profile?.phone_verification_status === "pending";
  const nowMs = useRequiredInfoNowMs(pendingPhone);
  return useMemo(
    () =>
      resolveMypageRequiredInfoRows({
        profile,
        profileFailed: loadFailed && !profile,
        address: {
          status: projection?.addressStatus ?? "unknown",
          label: projection?.addressPublicLabel ?? null,
          activeCount: projection?.addressActiveCount ?? null,
          failed: loadFailed && (projection?.addressStatus ?? "unknown") === "unknown",
        },
        nowMs,
      }),
    [loadFailed, nowMs, profile, projection?.addressActiveCount, projection?.addressPublicLabel, projection?.addressStatus],
  );
}

/**
 * 필수정보 — 프로필 카드 바로 아래, 아이디·전화번호 인증·대표 주소 3행을 **완료 여부와 관계없이 항상** 표시
 * (real-screen-redesign §11, Owner 승인 2026-10-20). 상태 확정 전 = 3행 스켈레톤, 실패 = 해당 행 「확인 불가」.
 * 주소 상태는 홈 모델이 소유한 `projection.addressStatus`·`addressPublicLabel`·`addressActiveCount` 만 사용
 * (대표주소 훅·주소 재조회 금지 — 루트 네트워크 계약).
 */
export function MypageRequiredInfoSummary({
  projection,
  onProfileRefresh,
  loadFailed = false,
  returnTo = "/mypage",
}: {
  projection: MypageHomeProjection | null;
  onProfileRefresh?: () => void;
  /** 주소·아이디·전화 화면에서 돌아올 곳 (홈 = /mypage, 계정·보안 분류 = 그 분류 화면) */
  returnTo?: string;
  /** 조회 실패 — 「확인 중」 고착 대신 해당 행 「확인 불가」 + [다시 시도] */
  loadFailed?: boolean;
}) {
  const onActivate = useRequiredInfoActivate(returnTo);
  const result = useMypageRequiredInfoResult(projection, loadFailed);

  return (
    <MypageRequiredInfoRowsCard
      result={result}
      onActivate={onActivate}
      onRetry={onProfileRefresh}
      recordFirstFold={returnTo === "/mypage"}
    />
  );
}

const noopActivate = () => {};
const PENDING_RESULT: MypageRequiredInfoResult = { settled: false };

/** 필수 정보 카드 대기 그림 — 하단 탭 뼈대·`loading.tsx`(`MypageHubFirstFold`)가 쓴다. 화면 자체 대기와 같은 카드(확정 전 상태) */
export function MypageRequiredInfoPendingCard() {
  return <MypageRequiredInfoRowsCard result={PENDING_RESULT} onActivate={noopActivate} />;
}
