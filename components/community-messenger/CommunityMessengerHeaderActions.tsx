"use client";

import { useSyncExternalStore } from "react";
import { Sam } from "@/lib/ui/sam-component-classes";
import {
  SAM_TIER1_HEADER_ACTION_BTN_CLASS,
  samTier1HeaderIconCluster,
  samTier1HeaderIconMicro,
  samTier1HeaderRightColumn,
} from "@/lib/ui/tier1-header-icon";
import { Tier1HeaderBellGlyph, Tier1HeaderSearchGlyph, Tier1HeaderSettingsGlyph } from "@/lib/ui/tier1-header-glyphs";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { Tier1NotificationAnchor } from "@/components/notifications/Tier1NotificationAnchor";
import type { MainTier1ChatActions } from "@/contexts/MainTier1ExtrasContext";
import {
  getNotificationBadgeCountServerSnapshot,
  getNotificationBadgeCountSnapshot,
  subscribeNotificationBadgeCount,
} from "@/lib/notifications/notification-badge-count-store";

/** 아이콘 칸 — 실제 버튼과 첫 화면 자리가 같은 크기(40×40) */
const HEADER_ICON_BTN_CLASS = `${Sam.headerAction} relative h-10 w-10 shrink-0 text-sam-fg ${samTier1HeaderIconMicro}`;

/** 종 배지 — `PhilifeHeaderNotificationInbox` 의 회원 배지와 같은 모양·자리 */
const BELL_BADGE_CLASS =
  "absolute right-0.5 top-0.5 flex h-[16px] min-w-[16px] items-center justify-center rounded-full bg-sam-danger px-0.5 text-[9px] font-bold leading-none text-sam-on-primary";

/**
 * 종 그림만(요청 없음) — 휴대폰에서 CSS 로 숨겨진 채 마운트되는 태블릿 막대 자리용.
 * 숫자는 배지 저장소에 이미 있는 값만 읽는다(알림 목록·숫자를 새로 부르지 않음 — 요청 예산 `docs/request-budget-ssot.md`).
 */
function StaticHeaderBell() {
  const snap = useSyncExternalStore(
    subscribeNotificationBadgeCount,
    getNotificationBadgeCountSnapshot,
    getNotificationBadgeCountServerSnapshot
  );
  const total = Math.max(0, Math.floor(Number(snap?.total) || 0));
  return (
    <span className="inline-flex shrink-0 items-center" data-cm-header-static-bell="" aria-hidden>
      <span className={`${SAM_TIER1_HEADER_ACTION_BTN_CLASS} relative`}>
        <Tier1HeaderBellGlyph />
        {total > 0 ? <span className={BELL_BADGE_CLASS}>{total > 99 ? "99+" : total}</span> : null}
      </span>
    </span>
  );
}

/**
 * telRING 허브 오른쪽: 검색(채팅 검색 하위 화면) / 설정(채팅 설정 하위 화면) / **종(통합 인박스 요약 시트 1장, 맨 끝)**.
 * 그룹 생성은 섹션 탭 행 우측(`MessengerHomeSectionTabs`).
 *
 * 머리글(휴대폰 1단 `RegionBarMainHubTier1`·태블릿 `MessengerSplitTopBar`)이 이 부품을 **늘 같은 자리**에 그린다.
 * 목록은 노드 대신 동작(`actions`)만 등록한다 — 동작이 없으면 같은 칸의 그림(`span`), 있으면 버튼.
 * 종은 세 번째 자식으로 트리 위치가 같아 목록 등록 전후 다시 붙지 않는다
 * (남은 위험 설계 판 2 §2-A — 예전에는 등록 때 종이 다른 트리로 바뀌어 두 번째 종이 소리 설정을 건너뛰어 소리 끔 그림이 빠졌다).
 *
 * 종: `live` = 실제 알림 버튼 · `static` = 같은 칸의 종 그림 + 배지 저장소 숫자(요청 없음).
 */
export function CommunityMessengerHeaderActions({
  actions = null,
  bell = "live",
}: {
  actions?: MainTier1ChatActions | null;
  bell?: "live" | "static";
}) {
  const { t } = useI18n();
  return (
    <div className={samTier1HeaderRightColumn}>
      <div
        className={samTier1HeaderIconCluster}
        data-cm-header-actions=""
        data-cm-header-actions-placeholder={actions ? undefined : ""}
      >
        {actions ? (
          <button
            type="button"
            data-cm-chat-search-open=""
            onClick={actions.onOpenSearch}
            className={HEADER_ICON_BTN_CLASS}
            aria-label={t("cm_ui_messenger_search")}
          >
            <Tier1HeaderSearchGlyph />
          </button>
        ) : (
          <span className={HEADER_ICON_BTN_CLASS} aria-hidden>
            <Tier1HeaderSearchGlyph />
          </span>
        )}
        {actions ? (
          <button
            type="button"
            onClick={actions.onOpenSettings}
            className={HEADER_ICON_BTN_CLASS}
            aria-label={t("nav_messenger_settings")}
          >
            <Tier1HeaderSettingsGlyph />
          </button>
        ) : (
          <span className={HEADER_ICON_BTN_CLASS} aria-hidden>
            <Tier1HeaderSettingsGlyph />
          </span>
        )}
        {bell === "live" ? <Tier1NotificationAnchor surface="tier1_inbox_bell" /> : <StaticHeaderBell />}
      </div>
    </div>
  );
}

/**
 * 첫 화면 자리 — 동작 없는 같은 부품(검색·설정 칸은 그림, 종은 실제/그림).
 * 휴대폰 1단 머리글·태블릿 위 막대 자리가 쓴다. 아이콘 그림은 Owner 2026-12-05 권장안 승인 범위.
 */
export function CommunityMessengerHeaderActionsPlaceholder({ bell = "live" }: { bell?: "live" | "static" } = {}) {
  return <CommunityMessengerHeaderActions actions={null} bell={bell} />;
}
