"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { DibaySecondaryTabRow } from "@/components/ui/DibaySecondaryTabRow";
import { DIBAY_SECONDARY_TAB_LABEL_CLASS, dibaySecondaryTabClass } from "@/lib/ui/dibay-secondary-tabs";
import type { CommunityTradeSwitchHub } from "@/lib/layout/mobile-top-tier1-rules";
import { triggerInteractionFeedback } from "@/lib/ui/light-tap-feedback";
import { goLoungeService, rememberLoungeService, type LoungeServiceId } from "@/lib/lounge/lounge-service-nav";

const ITEMS: ReadonlyArray<{ key: LoungeServiceId; labelKey: "nav_community_switch_info" | "nav_bottom_trade" | "moim_tab" }> = [
  { key: "community", labelKey: "nav_community_switch_info" },
  { key: "trade", labelKey: "nav_bottom_trade" },
  { key: "moim", labelKey: "moim_tab" },
];

/**
 * LOUNGE 2차 메뉴 「정보 공유 · 마켓 · 모임」 — 머리글 2단 (라운지 머리글 5판, Owner 「5판대로 구현」 2026-11-28,
 * `docs/audit/lounge-header-tier2-3-2026-11-28/audit.md` §3-00).
 * - 자리: 1단 바로 아래 2단. 각 메뉴의 지금 하위 줄(주제·판매/둘러보기/지역/카테고리·모임 카테고리)은 그 아래 3단.
 *   (예전 2026-11-12 「A 안」 3단 오른쪽 알약 전환을 대체)
 * - 모양: telRING 2차 메뉴(대화·친구·통화)와 같은 버튼 묶음 — `app/dibay-chrome-ssot.css` 「LOUNGE 2차 메뉴」 절
 *   (telRING 규격 Owner 2026-11-19 승인 값 그대로 · 태블릿·컴퓨터는 최대 454px 왼쪽 정렬).
 * - 누름: 진입 단일 규칙 `goLoungeService` — 그 메뉴의 마지막 3단 탭 · 메뉴 순서 방향 · 방문 기록 안 쌓음.
 * - 이 줄이 보이는 메뉴를 「마지막 라운지 메뉴」로 기억한다(하단 LOUNGE 가 돌아갈 곳).
 */
export function CommunityTradeSwitchRow({ active }: { active: CommunityTradeSwitchHub }) {
  const { t } = useI18n();
  const router = useRouter();
  useEffect(() => {
    rememberLoungeService(active);
  }, [active]);
  return (
    <DibaySecondaryTabRow
      data-dibay-lounge-service-tabs
      data-community-trade-switch-row
      data-dibay-tab-align="start"
      bordered
      autoScrollSelected={false}
      trackAriaLabel={t("nav.community")}
    >
      {ITEMS.map((it) => {
        const on = it.key === active;
        return (
          <button
            key={it.key}
            type="button"
            role="tab"
            aria-selected={on}
            aria-current={on ? "page" : undefined}
            data-lounge-service={it.key}
            className={dibaySecondaryTabClass(on)}
            onClick={() => {
              if (on) return;
              triggerInteractionFeedback("light");
              goLoungeService(router, active, it.key);
            }}
          >
            <span className={DIBAY_SECONDARY_TAB_LABEL_CLASS}>{t(it.labelKey)}</span>
          </button>
        );
      })}
    </DibaySecondaryTabRow>
  );
}
