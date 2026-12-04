"use client";

import { HUB_SKELETON_BLOCK } from "@/components/layout/hub-skeleton-parts";
import {
  MYPAGE_HOME_CARD_CLASS,
  MYPAGE_HOME_SECTION_HEADER_CLASS,
} from "@/lib/ui/mypage-home-styles";

/**
 * 내정보 홈 대기 칸 — 하단 탭 뼈대·`loading.tsx`(`MypageHubFirstFold`)와 내정보 화면 자체 대기(`MypageProfileSummary` 등)가
 * **같은 부품**을 쓴다 (전체 감사 `docs/audit/hub-entry-full-audit-2026-12-05.md` C6·M1). 정지 회색 하나(`HUB_SKELETON_BLOCK`) ·
 * 깜빡임 없음(예전 `animate-pulse` 제거, C5).
 *
 * 글자 줄 자리 = 실제 글자와 같은 글자 크기·줄 간격의 빈 줄 안에 회색 막대(`PendingLine`) — 줄 높이가 실제와 같다
 * (예전 대기 카드 207px ↔ 실제 271px: 줄 간격 1.5 를 빼고 막대 높이만 쌓았다).
 */

/** 글자 한 줄 자리 — `textClass` 는 실제 글자 줄과 같은 크기·줄 간격 클래스 */
export function PendingLine({ textClass, width, className = "" }: { textClass: string; width: number | string; className?: string }) {
  return (
    <span aria-hidden className={`relative block ${textClass} ${className}`}>
      {" "}
      <span
        className={`absolute left-0 top-1/2 h-[0.8em] -translate-y-1/2 ${HUB_SKELETON_BLOCK}`}
        style={{ width }}
      />
    </span>
  );
}

/** 프로필 카드 아래 두 줄(QR · CREW REP)과 같은 줄 모양 */
function ProfileRowPending({ titleWidth, hintWidth, trailing = false }: { titleWidth: number; hintWidth: number; trailing?: boolean }) {
  return (
    <div className="flex min-h-[44px] w-full items-center gap-3 border-t border-sam-border-soft px-4 py-3 md:px-5">
      <span className="flex w-9 shrink-0 items-center justify-center" aria-hidden>
        <span className="h-5 w-5 rounded-full bg-sam-surface-muted" />
      </span>
      <span className="min-w-0 flex-1">
        <PendingLine textClass="text-[14px]" width={titleWidth} />
        <PendingLine textClass="mt-0.5 text-[13px]" width={hintWidth} />
      </span>
      {trailing ? <span aria-hidden className={`block h-4 w-14 shrink-0 ${HUB_SKELETON_BLOCK}`} /> : null}
      <span aria-hidden className="h-4 w-4 shrink-0" />
    </div>
  );
}

/**
 * 프로필 카드 대기 — 실제 카드(`MypageProfileSummary`)와 같은 칸·같은 줄:
 * 제목 줄 → 사진 56 + 이름 16px · (아이디 13px) · 소개 13px(줄 간격 좁게) → QR 줄 → CREW REP 줄.
 * `handle` = 이 계정이 지난번 본 카드에 아이디 줄이 있었나(없으면 카드가 11.5px 낮다).
 */
export function MypageProfileSummaryPending({ handle = true }: { handle?: boolean }) {
  return (
    <section className={`${MYPAGE_HOME_CARD_CLASS} w-full self-start`} data-testid="mypage-profile-summary-skeleton" aria-busy="true">
      <div className={MYPAGE_HOME_SECTION_HEADER_CLASS}>
        <PendingLine textClass="text-[11px]" width={64} />
      </div>
      <div className="flex w-full items-center gap-3 px-4 py-3.5 md:px-5">
        <span className="h-14 w-14 shrink-0 rounded-full bg-sam-surface-muted" aria-hidden />
        <span className="min-w-0 flex-1">
          <PendingLine textClass="text-[16px]" width={120} />
          {handle ? <PendingLine textClass="mt-0.5 text-[13px]" width={80} /> : null}
          <PendingLine textClass="mt-1 text-[13px] leading-snug" width={160} />
        </span>
        <span aria-hidden className={`block h-4 w-16 shrink-0 ${HUB_SKELETON_BLOCK}`} />
      </div>
      <ProfileRowPending titleWidth={80} hintWidth={120} />
      <ProfileRowPending titleWidth={96} hintWidth={140} trailing />
    </section>
  );
}

/**
 * CMS 배너 자리 — 이 계정이 지난번 홈에서 배너를 봤으면 그 높이만큼 같은 카드 틀(`sam-card`)을 미리 둔다(감사 M3).
 * 배너가 없었으면 아무것도 그리지 않는다(흐름 간격 8px 도 생기지 않게).
 */
export function MypageCmsBannerSlot({ heightPx }: { heightPx: number }) {
  if (heightPx <= 0) return null;
  return <div className="sam-card min-h-[72px]" style={{ height: heightPx }} aria-hidden data-mypage-cms-banner-slot />;
}
