"use client";

import type { ReactNode } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { moimCls } from "@/components/moim/moim-classes";
import {
  moimHomeCategoryShapeKey,
  moimHomeShapeMemory,
  useMoimHomeRememberedCategory,
  type MoimHomeShape,
} from "@/lib/moim/moim-home-shape-memory";

/**
 * 모임 목록 대기 — 정지 그림(깜빡임 없음). 모임 첫 화면 자리(`MoimHubFirstFold`)·모임 화면 자체 대기가 같은 부품을 쓴다
 * (전체 감사 `docs/audit/hub-entry-full-audit-2026-12-05.md` C5·L8 · Owner 「승인, 구현」 2026-12-05 — 예전 깜빡이는 막대 제거).
 * 가벼운 부품 — 하단 탭 뼈대에서도 부르므로 `moim-ui`(알림창 등)를 끌어오지 않는다.
 *
 * 카드 높이: 실제 카드(`MoimCard`)와 **같은 줄 클래스**(이름·소개·정보 줄, 같은 글자 크기·줄 높이·고정 높이)에 회색 막대만 넣는다
 * → 대기 카드 = 실제 카드(소개 있음·없음·배지 모두 88px) (남은 위험 설계 판 2 §2-G · 예전 대기 82px vs 실제 86.5·87.75px).
 */
export function MoimListSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="grid gap-2 px-4" aria-hidden>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className={`${moimCls.card} flex min-w-0 gap-3 p-3`} data-moim-card-skeleton="">
          <div className="h-14 w-14 shrink-0 rounded-ui-rect bg-sam-surface-muted" />
          <div className={moimCls.cardText}>
            <p className={moimCls.cardName}>
              <span className="inline-block h-3.5 w-2/3 rounded-ui-rect bg-sam-surface-muted align-middle" />
            </p>
            <p className={moimCls.cardIntro}>
              <span className="inline-block h-3 w-1/2 rounded-ui-rect bg-sam-surface-muted align-middle" />
            </p>
            <div className={moimCls.cardMeta}>
              <span className="inline-block h-3 w-2/5 rounded-ui-rect bg-sam-surface-muted" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

const BAR = "rounded-ui-rect bg-sam-surface-muted";

/**
 * 회원 「내 모임」 구역 자리 — 실제 구역(`MoimTabHome`)과 같은 머리 줄(`sectionHead` + 오른쪽 20px 칸)·같은 줄 높이(`mineRow` 114px).
 * 회원이면 실제 화면은 모임 유무와 무관하게 이 구역을 늘 그린다 → 데이터가 와도 목록 위로 끼어드는 것이 없다 (남은 위험 설계 판 2 §2-G·§7-2-8).
 */
export function MoimMineSectionPlaceholder() {
  return (
    <section aria-hidden data-moim-mine-placeholder="">
      <div className={moimCls.sectionHead}>
        <span className={`${moimCls.sectionTitle} relative`}>
          <span className="invisible">00</span>
          <span className={`absolute left-0 top-1/2 h-4 w-16 -translate-y-1/2 ${BAR}`} />
        </span>
        <span className={moimCls.sectionHeadAside}>
          <span className={`h-3 w-10 ${BAR}`} />
        </span>
      </div>
      <div className={moimCls.mineRow}>
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="flex h-[114px] w-[76px] shrink-0 flex-col items-center gap-1">
            <div className={`h-[60px] w-[60px] shrink-0 rounded-full bg-sam-surface-muted`} />
            <div className={`mt-1 h-3 w-12 ${BAR}`} />
          </div>
        ))}
      </div>
    </section>
  );
}

/** 회원 「내 글·댓글」 줄 자리 — 실제 줄과 같은 클래스(44px) */
export function MoimMyContentRowPlaceholder() {
  return (
    <div className={moimCls.myContentRow} aria-hidden data-moim-my-content-placeholder="">
      <span className={`h-3 w-24 ${BAR}`} />
    </div>
  );
}

/** 모임 빈·안내 상태 틀 — 실제 화면(`MoimEmptyState`)과 자리(`MoimLocalListPlaceholder`)가 같은 틀을 쓴다 */
export function MoimEmptyStateFrame({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
      <p className="text-[14px] leading-relaxed text-sam-muted">{children}</p>
      {action}
    </div>
  );
}

/**
 * 동네 모임 구역 제목 — 실제 화면과 같은 문구 규칙(전체 지역 / 「{도시} 모임」 / 우리 동네 모임).
 * `shape` 가 없으면(기억 없음) null — 부르는 쪽이 막대를 그린다.
 */
export function useMoimLocalTitleFromShape(shape: MoimHomeShape | null): string | null {
  const { t } = useI18n();
  if (!shape) return null;
  if (shape.title === "all_regions") return t("moim_home_all_regions_title");
  if (shape.title === "city" && shape.city) return t("moim_home_local_city_title", { city: shape.city });
  return t("moim_home_local_title");
}

/**
 * 동네 모임 목록 자리 — 이 계정이 이 카테고리에서 마지막으로 본 모양(카드 수 · 빈 안내 · 주소 안내)과 같은 칸.
 * 기억이 없으면 예전처럼 카드 3칸. 첫 화면 자리(`MoimHubFirstFold`)와 화면 자체 대기(`MoimLocalList` 받는 중)가 같은 부품을 쓴다.
 * `category` 를 넘기지 않으면 탭 세션에 기억한 카테고리(첫 화면 자리).
 */
export function MoimLocalListPlaceholder({ category }: { category?: string | null }) {
  const { t } = useI18n();
  const remembered = useMoimHomeRememberedCategory();
  const shape = moimHomeShapeMemory.useShape();
  const list = shape?.lists[moimHomeCategoryShapeKey(category === undefined ? remembered : category)] ?? null;
  if (!list || list.body === "cards") return <MoimListSkeleton rows={list?.cards || 3} />;
  if (list.body === "no_address" || list.body === "city_unresolved") {
    const unresolved = list.body === "city_unresolved";
    return (
      <div aria-hidden data-moim-local-placeholder={list.body}>
        <MoimEmptyStateFrame
          action={
            <span className={`${moimCls.btnSecondary} ${moimCls.btnSm} invisible`}>
              {t(unresolved ? "moim_address_check_cta" : "moim_home_address_cta")}
            </span>
          }
        >
          {t(unresolved ? "moim_home_city_unresolved" : "moim_home_no_address")}
        </MoimEmptyStateFrame>
      </div>
    );
  }
  return (
    <div aria-hidden data-moim-local-placeholder={list.body}>
      <MoimEmptyStateFrame>
        {t(list.body === "empty_preparing" ? "moim_home_local_empty_preparing" : "moim_home_local_empty")}
      </MoimEmptyStateFrame>
    </div>
  );
}
