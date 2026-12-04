"use client";

import { Sam } from "@/lib/ui/sam-component-classes";
import {
  SAM_TIER1_HEADER_ACTION_BTN_CLASS,
  samTier1HeaderIconCluster,
  samTier1HeaderIconMicro,
} from "@/lib/ui/tier1-header-icon";
import { Tier1HeaderBellGlyph, Tier1HeaderSearchGlyph, Tier1HeaderSettingsGlyph } from "@/lib/ui/tier1-header-glyphs";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { Tier1NotificationAnchor } from "@/components/notifications/Tier1NotificationAnchor";

/** 아이콘 칸 — 실제 버튼과 첫 화면 자리가 같은 크기(40×40) */
const HEADER_ICON_BTN_CLASS = `${Sam.headerAction} relative h-10 w-10 shrink-0 text-sam-fg ${samTier1HeaderIconMicro}`;

/**
 * 메신저 홈 상단 우측: 검색(채팅 검색 하위 화면) / 설정(채팅 설정 하위 화면) / **종(통합 인박스 요약 시트 1장, 맨 끝)**.
 * 그룹 생성은 섹션 탭 행 우측(`MessengerHomeSectionTabs`).
 * 종 모달 안 이중 「알림 센터」 카드는 두지 않는다 — 탭·전체보기로만 진입.
 */
export function CommunityMessengerHeaderActions({
  onOpenSearch,
  onOpenSettings,
}: {
  messengerAlertSummary?: {
    groupInviteCount: number;
    missedCallCount: number;
    importantCount: number;
  };
  onOpenSearch: () => void;
  /** @deprecated 종 모달 단일화 — 호출부 호환용, 미사용 */
  onOpenNotificationCenter?: () => void;
  onOpenSettings: () => void;
}) {
  const { t } = useI18n();
  const iconBtn = HEADER_ICON_BTN_CLASS;

  // Header Bell digit = Domain projection only (no invite/missed/important re-add).

  return (
    <div className={samTier1HeaderIconCluster}>
      <button
        type="button"
        data-cm-chat-search-open=""
        onClick={onOpenSearch}
        className={iconBtn}
        aria-label={t("cm_ui_messenger_search")}
      >
        <Tier1HeaderSearchGlyph />
      </button>
      <button type="button" onClick={onOpenSettings} className={iconBtn} aria-label={t("nav_messenger_settings")}>
        <Tier1HeaderSettingsGlyph />
      </button>
      <Tier1NotificationAnchor surface="tier1_inbox_bell" />
    </div>
  );
}

/**
 * 첫 화면 자리 — 검색·설정·종 아이콘을 실제와 같은 칸·같은 그림으로 먼저 그린다(누르는 동작은 목록이 붙은 뒤 실제 버튼이 맡는다).
 * 휴대폰 1단 머리글(목표가 telRING 일 때 누른 프레임부터)·태블릿 위 막대 자리가 쓴다. 아이콘 그림은 Owner 2026-12-05 권장안 승인 범위.
 * 종: `live` = 실제 알림 버튼 그대로(같은 숫자) · `static` = 같은 칸의 종 그림만 — 휴대폰에서 CSS 로 숨겨지는 태블릿 막대 자리가
 * 알림 버튼을 하나 더 띄워 알림 목록을 또 부르지 않게 한다(요청 예산 `docs/request-budget-ssot.md`).
 * 전체 감사 `docs/audit/hub-entry-full-audit-2026-12-05.md` T7 — 예전에는 목록 대기 단계에서 아이콘 3개가 갑자기 나타났다.
 */
export function CommunityMessengerHeaderActionsPlaceholder({ bell = "live" }: { bell?: "live" | "static" } = {}) {
  return (
    <div className={samTier1HeaderIconCluster} data-cm-header-actions-placeholder="">
      <span className={HEADER_ICON_BTN_CLASS} aria-hidden>
        <Tier1HeaderSearchGlyph />
      </span>
      <span className={HEADER_ICON_BTN_CLASS} aria-hidden>
        <Tier1HeaderSettingsGlyph />
      </span>
      {bell === "live" ? (
        <Tier1NotificationAnchor surface="tier1_inbox_bell" />
      ) : (
        <span className="inline-flex shrink-0 items-center" aria-hidden>
          <span className={`${SAM_TIER1_HEADER_ACTION_BTN_CLASS} relative`}>
            <Tier1HeaderBellGlyph />
          </span>
        </span>
      )}
    </div>
  );
}
