"use client";

import type { CSSProperties, ReactNode } from "react";
import { usePathname } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { CommunityMessengerHeaderActions } from "@/components/community-messenger/CommunityMessengerHeaderActions";
import { NAV_DOT_LABEL_KEYS } from "@/lib/main-menu/bottom-nav-config";
import { useMessengerSplitChrome } from "@/components/community-messenger/MessengerSplitChromeContext";
import { SectorHeaderBackButton } from "@/components/layout/sector-header";
import { MESSENGER_SPLIT_LIST_PANE_CLASS } from "@/lib/ui/messenger-split-pane-layout";
import { dibayDomainChromeElementPropsForId, useDibayDomainChromeElementProps } from "@/lib/ui/dibay-domain-chrome";
import { parseCommunityMessengerRoomIdFromPathname } from "@/lib/community-messenger/messenger-room-pathname";
import { TelringHubTitle } from "@/components/layout/TelringHubTitle";

/** 뒤로 = 자체 헤더 공통 48×48 (`sector-header-back--touch`), 행 왼쪽 여백 8px → ‹ 화면 끝 16px (크롬 S1·S2) */
const SPLIT_BACK_CLASS = "sector-header-back--touch -ml-1";
/** 뒤로 없을 때 같은 폭(48 − 4) 자리 — 제목 시작선 고정 */
const SPLIT_BACK_SPACER_CLASS = "inline-block h-12 w-11 shrink-0";
/** 제목 = 공통 헤더 토큰 (`--sector-header-title-*`) */
const SPLIT_TITLE_CLASS =
  "min-w-0 flex-1 truncate text-left text-[length:var(--sector-header-title-size)] font-[number:var(--sector-header-title-weight)] leading-[var(--sector-header-title-lh)] tracking-[var(--sector-header-title-tracking)] text-[color:var(--sector-header-title-color,#243832)]";

/**
 * 768px+ Kakao형 — 좌측 목록 pane 너비에 뒤로·제목.
 *
 * Room route ownership (DOM, not CSS hide):
 * - List column: this bar overlays list pane only (`list-column-only`)
 * - Room pane: `CommunityMessengerRoomPhase2Header` is the sole room header (safe-top owned there)
 * - Trailing home search/settings cluster is not painted over the room pane
 */
export function MessengerSplitTopBar({ className = "" }: { className?: string }) {
  const ctx = useMessengerSplitChrome();
  const pathname = usePathname();
  const domainChrome = useDibayDomainChromeElementProps(pathname);
  const roomId = parseCommunityMessengerRoomIdFromPathname(pathname);
  const roomPaneActive = Boolean(roomId);
  const { t } = useI18n();
  if (!ctx) return null;
  const { titleText, hubTitle, showBack, backHref, headerActionsNode, chatActions } = ctx.chrome;
  const titleRaw = titleText.trim();
  /**
   * 메신저 홈인데 목록이 아직 막대를 등록하지 않은 틀(빈 제목) — 빈 막대 대신 첫 화면 자리와 같은 워드마크·아이콘 자리
   * (감사 T2 · 등록 전 한 틀이 비면 「뼈대 → 빈 막대 → 막대」로 바뀐다).
   */
  const hubFallback =
    !roomPaneActive && titleRaw === "" && (pathname ?? "").split("?")[0]?.replace(/\/+$/, "") === "/community-messenger";
  /** 메신저 홈 = 휴대폰 1단과 같은 telRING 워드마크(20px/800/#0B421A · RING 노랑), 하위 화면은 17px/600 그대로 (시안 §4-1) */
  const title = hubTitle ? (
    <span className="dibay-hub-title" data-dibay-hub-title="chat">
      <TelringHubTitle label={titleRaw} />
    </span>
  ) : (
    titleRaw
  );

  if (roomPaneActive) {
    return (
      <header
        data-messenger-split-top-bar
        data-messenger-split-top-bar-mode="list-column-only"
        data-dibay-domain={domainChrome["data-dibay-domain"]}
        style={domainChrome.style}
        className={`pointer-events-none relative z-30 h-0 w-full shrink-0 ${className}`}
      >
        <div
          className={`pointer-events-auto absolute left-0 top-0 z-30 flex min-h-[calc(var(--sector-header-h,52px)+var(--safe-top))] min-w-0 shrink-0 items-end gap-0.5 border-b border-r border-[color:var(--dibay-domain-divider,var(--sam-border))] bg-[color:var(--dibay-domain-surface,var(--messenger-bg,#fff))]/95 pb-0 pl-[max(0.5rem,var(--safe-left))] pr-2 pt-[var(--safe-top)] backdrop-blur-[10px] ${MESSENGER_SPLIT_LIST_PANE_CLASS}`}
        >
          <div className="flex min-h-[length:var(--sector-header-h,52px)] w-full min-w-0 items-center gap-0.5">
            {showBack && backHref ? (
              <SectorHeaderBackButton backHref={backHref} preferHistoryBack={false} className={SPLIT_BACK_CLASS} />
            ) : (
              <span className={SPLIT_BACK_SPACER_CLASS} aria-hidden />
            )}
            <h1 className={SPLIT_TITLE_CLASS}>
              {title}
            </h1>
          </div>
        </div>
      </header>
    );
  }

  return (
    <MessengerSplitTopBarFullFrame
      className={className}
      domainAttr={domainChrome["data-dibay-domain"]}
      domainStyle={domainChrome.style}
      leading={
        showBack && backHref ? (
          <SectorHeaderBackButton backHref={backHref} preferHistoryBack={false} className={SPLIT_BACK_CLASS} />
        ) : (
          <span className={SPLIT_BACK_SPACER_CLASS} aria-hidden />
        )
      }
      title={hubFallback ? <MessengerSplitHubTitle label={t(NAV_DOT_LABEL_KEYS.chat)} /> : title}
      actions={
        /**
         * 허브(등록 전 빈 틀·등록 뒤) = 같은 부품·같은 자리 — 등록 전은 그림, 등록 뒤는 버튼, 종은 다시 붙지 않는다(남은 위험 설계 판 2 §2-A).
         * 하위 화면·거래/주문 채팅·연락처는 등록한 노드 그대로.
         */
        hubFallback || chatActions ? <CommunityMessengerHeaderActions actions={chatActions ?? null} /> : headerActionsNode
      }
    />
  );
}

/** 메신저 홈 제목 = telRING 워드마크 (실제 막대·첫 화면 자리 공용) */
function MessengerSplitHubTitle({ label }: { label: string }) {
  return (
    <span className="dibay-hub-title" data-dibay-hub-title="chat">
      <TelringHubTitle label={label} />
    </span>
  );
}

/**
 * 768px+ 위 막대 틀(전체 폭 모드) — 표시 전용. 실제 막대와 첫 화면 자리(`MessengerSplitTopBarHubPlaceholder`)가 같은 틀을 쓴다
 * (전체 감사 `docs/audit/hub-entry-full-audit-2026-12-05.md` T2 · 예전 뼈대는 가짜 제목 줄 48px 이라 목록이 s+15px 내려갔다).
 * 높이 = 안전영역 + 52 + 아래선 1 · 왼쪽 칸 = 목록 칸 폭(clamp) + 오른쪽 선 · 바탕 = 도메인(chat) 색.
 */
export function MessengerSplitTopBarFullFrame({
  leading,
  title,
  actions,
  domainAttr,
  domainStyle,
  className = "",
  placeholder = false,
}: {
  leading: ReactNode;
  title: ReactNode;
  actions: ReactNode;
  domainAttr: string;
  domainStyle: CSSProperties;
  className?: string;
  /** 첫 화면 자리 — 실제 막대 표식(`data-messenger-split-top-bar`)을 달지 않는다(측정·선택자 오인 방지) */
  placeholder?: boolean;
}) {
  const marker = placeholder
    ? { "data-messenger-split-top-bar-placeholder": "" }
    : { "data-messenger-split-top-bar": "", "data-messenger-split-top-bar-mode": "full" };
  return (
    <header
      {...marker}
      data-dibay-domain={domainAttr}
      style={domainStyle}
      className={`sticky top-0 z-30 flex w-full min-w-0 shrink-0 border-b border-[color:var(--dibay-domain-divider,var(--sam-border))] bg-[color:var(--dibay-domain-surface,var(--messenger-bg,#fff))]/95 pt-[var(--safe-top)] backdrop-blur-[10px] ${className}`}
    >
      <div className="flex min-h-[length:var(--sector-header-h,52px)] w-full min-w-0 items-stretch">
        <div
          className={`flex min-w-0 shrink-0 items-center gap-0.5 border-[color:var(--dibay-domain-divider,var(--sam-border))] pl-[max(0.5rem,var(--safe-left))] pr-2 min-[768px]:border-r ${MESSENGER_SPLIT_LIST_PANE_CLASS}`}
        >
          {leading}
          <h1 className={SPLIT_TITLE_CLASS}>
            {title}
          </h1>
        </div>
        <div className="min-w-0 flex-1" aria-hidden />
        <div className="flex shrink-0 items-center justify-end gap-[length:var(--sector-header-icon-cluster-gap,8px)] pr-[max(0.75rem,var(--safe-right))]">
          {actions}
        </div>
      </div>
    </header>
  );
}

/**
 * 태블릿 telRING 첫 화면 자리의 위 막대 — 하단 탭 뼈대·문서 첫 그림·화면 대기가 함께 쓴다.
 * 워드마크(Owner 2026-12-05 권장안 승인: 브랜드 워드마크 허용)·아이콘 3개 자리. 뒤로 없음(허브).
 * 종은 그림만(휴대폰에서도 CSS 로 숨긴 채 마운트되므로 알림 버튼을 또 띄우지 않는다).
 */
export function MessengerSplitTopBarHubPlaceholder() {
  const { t } = useI18n();
  const domain = dibayDomainChromeElementPropsForId("chat");
  return (
    <MessengerSplitTopBarFullFrame
      placeholder
      domainAttr={domain["data-dibay-domain"]}
      domainStyle={domain.style}
      leading={<span className={SPLIT_BACK_SPACER_CLASS} aria-hidden />}
      title={<MessengerSplitHubTitle label={t(NAV_DOT_LABEL_KEYS.chat)} />}
      actions={<CommunityMessengerHeaderActions actions={null} bell="static" />}
    />
  );
}

/**
 * 태블릿 손님 telRING 위 막대 — 워드마크만(검색·설정·종 칸 없음). 손님 자리와 최종 손님 화면이 같은 막대를 쓴다
 * (남은 위험 설계 §2-I-1 · 예전 태블릿 손님 화면은 제목 줄이 없었다). 휴대폰에서는 CSS 로 숨긴다(앱 머리글이 있다).
 */
export function MessengerSplitTopBarGuest() {
  const { t } = useI18n();
  const domain = dibayDomainChromeElementPropsForId("chat");
  return (
    <div className="hidden min-[768px]:block" data-messenger-split-top-bar-guest="">
      <MessengerSplitTopBarFullFrame
        placeholder
        domainAttr={domain["data-dibay-domain"]}
        domainStyle={domain.style}
        leading={<span className={SPLIT_BACK_SPACER_CLASS} aria-hidden />}
        title={<MessengerSplitHubTitle label={t(NAV_DOT_LABEL_KEYS.chat)} />}
        actions={null}
      />
    </div>
  );
}
