"use client";

import "@/app/messenger-wallpaper.css";
import type { ReactNode } from "react";
import { Phone } from "lucide-react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { HUB_SKELETON_BLOCK } from "@/components/layout/hub-skeleton-parts";
import {
  MessengerSplitTopBarGuest,
  MessengerSplitTopBarHubPlaceholder,
} from "@/components/community-messenger/MessengerSplitTopBar";
import { useClientMembershipState } from "@/hooks/use-client-membership-state";
import { hasLoginCookieInDocument, useLoginCookieGuestHint } from "@/lib/auth/login-cookie-hint";
import {
  MESSENGER_MAIN_SECTION_TAB_ORDER,
  inboxKindToChatListChip,
  resolveMessengerChatFilters,
  resolveMessengerSection,
  type MessengerMainSection,
} from "@/lib/community-messenger/messenger-ia";
import { PHILIFE_FB_CARD_CLASS } from "@/lib/philife/philife-flat-ui-classes";
import { Sam } from "@/lib/ui/css-vars";
import {
  DIBAY_CHROME_SECONDARY_HOST_BORDERED_CLASS,
  DIBAY_SECONDARY_TAB_INNER_CLASS,
  DIBAY_SECONDARY_TAB_ROW_CLASS,
  DIBAY_SECONDARY_TAB_TRACK_CLASS,
  dibaySecondaryTabClass,
} from "@/lib/ui/dibay-secondary-tabs";
import { MESSENGER_SPLIT_LIST_PANE_BORDER_CLASS } from "@/lib/ui/messenger-split-pane-layout";

/**
 * telRING 첫 화면 자리 부품 — 하단 탭 뼈대(`BottomNavHubSkeleton`)·`loading.tsx`·문서 첫 그림·Suspense 대체 그림·
 * 목록 칸 자체 대기(`CommunityMessengerHomeListPane`)·회원 확인 대기(`CommunityMessengerGuestGate`)가 **이 파일의 부품만** 쓴다.
 * 전체 감사 `docs/audit/hub-entry-full-audit-2026-12-05.md` §3-2 T1~T13 · §4-3 · §9 (Owner 「승인, 구현」 2026-12-05).
 *
 * 높이(s = 상태바 안전영역, 첫 목록 줄 위치 — 모든 단계 같음):
 * - 휴대폰(768 미만): 앱 머리글 s+53 → 대화·친구·통화 55 → 전체·거래·주문 45 → 목록 줄 = s+153
 * - 태블릿(768 이상): 위 막대 s+53(이 파일이 같은 틀로 그림) → 55 → 45 → 목록 줄 = s+153
 * 정지 그림(깜빡임·스피너 없음). 실제 바깥 틀 클래스·속성(`data-dibay-tab-tier`·`data-cm-messenger-section-tabs`)을 그대로 써서 같은 CSS 가 붙는다.
 * 글자: 브랜드 워드마크·아이콘만(Owner 2026-12-05 권장안 승인). 탭 이름 자리는 회색 막대.
 */

const BLOCK = HUB_SKELETON_BLOCK;

/** 휴대폰·태블릿 중 어디에 그릴지 — CSS 만(화면 폭을 JS 로 재지 않음 → 서버·첫 그림 일치) */
export type ChatHubPartVisibility = "all" | "split" | "none";

function visibilityClass(v: ChatHubPartVisibility): string | undefined {
  return v === "split" ? "hidden min-[768px]:block" : undefined;
}

/**
 * 채팅 목록 줄 — 실제 줄과 같은 크기.
 * - 일반 대화: 줄 72px · 사진 48px 원 (`app/messenger-presentation.css` 기본 행)
 * - 거래 채팅(`trade`) 84px · 주문 채팅(`delivery`) 72px · 네모 사진
 */
export function ChatListPendingRows({
  count = 7,
  variant = "avatar",
}: {
  count?: number;
  variant?: "avatar" | "trade" | "delivery";
}) {
  const square = variant !== "avatar";
  const rowH = variant === "trade" ? "h-[84px]" : "h-[72px]";
  return (
    <div className="flex flex-col" data-chat-list-pending-rows={square ? "square" : "avatar"}>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className={`flex ${rowH} items-center gap-3 bg-sam-surface px-4`}>
          <div className={`h-12 w-12 shrink-0 bg-sam-surface-muted ${square ? "rounded-ui-rect" : "rounded-full"}`} />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <div className={`h-4 w-2/3 ${BLOCK}`} />
            <div className={`h-3 w-5/6 ${BLOCK}`} />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * 대화·친구·통화 자리 — 실제(`MessengerHomeSectionTabs`)와 같은 55px 둥근 3칸 묶음(줄 54 + 아래선 1).
 * `app/dibay-chrome-ssot.css` 「telRING 2차 메뉴」 규칙이 그대로 붙도록 같은 속성을 단다. 선택 칸 = 초록(#296044).
 * 예전 뼈대는 밑줄 탭 45px 이라 10px 차이·모양·색이 달랐다(감사 T3, 실기 12-05 00:33).
 */
export function ChatSectionTabsPlaceholder({ section }: { section: MessengerMainSection }) {
  return (
    <div
      className={`${DIBAY_CHROME_SECONDARY_HOST_BORDERED_CLASS} w-full min-w-0`}
      data-dibay-nav="secondary"
      data-dibay-tab-tier="section"
      data-cm-messenger-section-tabs=""
      data-cm-primary-nav=""
      data-dibay-tab-align="start"
      data-cm-section-tabs-placeholder=""
      aria-hidden
    >
      <div className={DIBAY_SECONDARY_TAB_INNER_CLASS}>
        <div className={DIBAY_SECONDARY_TAB_ROW_CLASS}>
          <div className={DIBAY_SECONDARY_TAB_TRACK_CLASS}>
            {MESSENGER_MAIN_SECTION_TAB_ORDER.map((s) => {
              const active = s === section;
              return (
                <span key={s} className={dibaySecondaryTabClass(active)} data-active={active ? "true" : "false"}>
                  <span className={`inline-block h-3.5 w-9 rounded-ui-rect ${active ? "bg-white/40" : "bg-sam-surface-muted"}`} />
                </span>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * 밑줄 탭 줄 자리 — 첫 칸 선택(초록 2px 밑줄, 같은 CSS).
 * - `inbox`: 대화 탭 「전체 · 거래 채팅 · 주문 채팅」 44 + 아래선 1 (`MessengerChatsScreen` 과 같은 속성)
 * - `trade`·`delivery`: 거래·주문 채팅 목록 탭 42 + 아래선 1 (`data-cm-messenger-pillar-tabs`, 시안 「9」「10」)
 */
export function ChatPillarTabsPlaceholder({ variant }: { variant: "inbox" | "trade" | "delivery" }) {
  const pillarTabs = variant !== "inbox";
  const widths = variant === "delivery" ? ["w-12", "w-12"] : ["w-8", "w-16", "w-16"];
  return (
    <div
      className={`${DIBAY_CHROME_SECONDARY_HOST_BORDERED_CLASS} w-full min-w-0`}
      data-dibay-nav="secondary"
      data-dibay-tab-tier="section"
      data-dibay-tab-align="start"
      data-cm-messenger-pillar-tabs={pillarTabs ? "" : undefined}
      data-cm-pillar-tabs-placeholder={variant}
      aria-hidden
    >
      <div className={DIBAY_SECONDARY_TAB_INNER_CLASS}>
        <div className={DIBAY_SECONDARY_TAB_ROW_CLASS}>
          <div className={DIBAY_SECONDARY_TAB_TRACK_CLASS}>
            {widths.map((w, i) => (
              <span key={i} className={dibaySecondaryTabClass(i === 0)}>
                <span className={`inline-block h-3.5 ${w} ${BLOCK}`} />
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** 친구 탭 찾기 줄 자리 — 실제: 탭 줄과 간격 8 · 입력칸 38 · 아래 6 (`MessengerHomeMainSections`·`MessengerHomeInlineFriendSearch`) */
export function ChatFriendSearchRowPlaceholder() {
  return (
    <div
      className="box-border pb-1.5 pl-[max(1rem,var(--safe-left))] pr-[max(1rem,var(--safe-right))] pt-2"
      data-cm-pending-friend-search
    >
      <div className="h-[38px] w-full bg-sam-surface-muted" />
    </div>
  );
}

/**
 * 목록 칸 첫 화면 자리 — 머리(대화·친구·통화 / 전체·거래·주문 / 친구 찾기) + 목록 줄.
 * `sectionTabsNode` 를 주면 그 자리에 실제 탭을 그린다(목록 칸 자체 대기 단계 — 같은 높이, 회색 막대 → 실제 글자·배지).
 */
export function ChatHubListPanePending({
  section,
  sectionTabs,
  pillarRow,
  friendSearch,
  sectionTabsNode,
  variant = "avatar",
}: {
  section: MessengerMainSection;
  sectionTabs: ChatHubPartVisibility;
  pillarRow: ChatHubPartVisibility;
  friendSearch: boolean;
  sectionTabsNode?: ReactNode;
  variant?: "avatar" | "trade" | "delivery";
}) {
  return (
    <div data-chat-hub-list-pending="" data-chat-hub-section-tabs={sectionTabs} data-chat-hub-pillar-row={pillarRow}>
      {sectionTabs !== "none" ? (
        <div className={visibilityClass(sectionTabs)}>{sectionTabsNode ?? <ChatSectionTabsPlaceholder section={section} />}</div>
      ) : null}
      {friendSearch ? <ChatFriendSearchRowPlaceholder /> : null}
      {pillarRow !== "none" ? (
        <div className={visibilityClass(pillarRow)}>
          <ChatPillarTabsPlaceholder variant="inbox" />
        </div>
      ) : null}
      <ChatListPendingRows count={7} variant={variant} />
    </div>
  );
}

export type ChatHubFirstFoldShape = {
  section: MessengerMainSection;
  sectionTabs: ChatHubPartVisibility;
  pillarRow: ChatHubPartVisibility;
  friendSearch: boolean;
};

/**
 * 목표 주소(경로 + 검색) → 실제 첫 화면과 같은 머리 모양 (감사 T4·T11·§9).
 * - 휴대폰 목록은 `inbox || filter` 를 받고(`page.tsx`), 태블릿 왼쪽 목록은 `filter` 만 받는다(`MessengerSplitListPane`)
 *   → `inbox=unread` 면 전체·거래·주문 줄이 휴대폰엔 없고 태블릿엔 있다(지금 실제 동작 그대로).
 * - 줄 조건 = `MessengerChatsScreen` showPillarSummaryRows(대화 + 칩 「전체」 + 요약 있음 = 안 읽음 아님).
 * - 휴대폰 보관함은 대화·친구·통화 줄이 없다(`MessengerHomeMainSections` showTabsRow).
 * - 검색값이 없으면(문서 첫 그림) 실제 탭 주소의 기본 모양 = 대화 + 전체.
 */
export function resolveChatHubFirstFoldShape(targetPath: string | null | undefined): ChatHubFirstFoldShape {
  const q = new URLSearchParams((targetPath ?? "").split("?")[1] ?? "");
  const get = (k: string) => q.get(k)?.trim() || undefined;
  const tab = get("tab");
  const section = resolveMessengerSection(get("section"), tab);
  const kind = get("kind");
  const phone = resolveMessengerChatFilters(get("inbox") || get("filter"), kind, tab);
  const split = resolveMessengerChatFilters(get("filter"), kind, tab);
  const rowFor = (f: { inbox: "all" | "unread" | "pinned"; kind: Parameters<typeof inboxKindToChatListChip>[1] }) =>
    section === "chats" && f.inbox !== "unread" && inboxKindToChatListChip(f.inbox, f.kind) === "all";
  const phoneRow = rowFor(phone);
  const splitRow = rowFor(split);
  return {
    section,
    sectionTabs: section === "archive" ? "split" : "all",
    pillarRow: phoneRow ? "all" : splitRow ? "split" : "none",
    friendSearch: section === "friends",
  };
}

/** 목록 칸만(위 막대·오른쪽 칸 없음) — 휴대폰 `page.tsx` 대체 그림·태블릿 왼쪽 목록 칸 대체 그림 */
export function ChatHubListPaneForPath({ targetPath }: { targetPath: string | null | undefined }) {
  const shape = resolveChatHubFirstFoldShape(targetPath);
  return (
    <ChatHubListPanePending
      section={shape.section}
      sectionTabs={shape.sectionTabs}
      pillarRow={shape.pillarRow}
      friendSearch={shape.friendSearch}
    />
  );
}

/**
 * 이 기기에 로그인 쿠키(`sb-…-auth-token`)가 있나 — 예전 호출부 호환용.
 * 정의는 손님 모양 판정 단일 파일(`lib/auth/login-cookie-hint.ts`, 서버와 같은 쿠키 이름 규칙)에 둔다.
 */
export function hasSupabaseLoginCookie(cookieRaw: string): boolean {
  return hasLoginCookieInDocument(cookieRaw);
}

/**
 * 손님 화면 자리 — 회원 확인 결과가 있으면 그 결과, 확인 중이면 손님 모양 판정 단일 정의(쿠키 기준).
 * 서버(문서 첫 그림)도 레이아웃이 본 쿠키로 같은 판정을 한다 → 손님 문서 첫 그림도 손님 자리(남은 위험 설계 판 2 §7-2-5).
 */
function useChatHubLikelyGuest(): boolean {
  const membership = useClientMembershipState("chat-hub-first-fold");
  const guestHint = useLoginCookieGuestHint();
  if (membership.status === "guest") return true;
  if (membership.status === "member") return false;
  return guestHint;
}

/**
 * 손님 안내 카드 자리 — `CommunityMessengerGuestGate` 손님 화면(바깥 여백 + `GuestLoginRequiredPanel`)과 같은 틀·같은 크기.
 * 글자는 실제 문구를 투명하게 넣어 줄 수·높이를 그대로 맞추고(보이는 것은 회색 막대), 버튼은 같은 초록 칸(글자 없음).
 * 감사 T10 — 예전에는 문서 열기 + 쿠키 없음이면 스피너 → 카드였다.
 */
export function MessengerGuestIntroPlaceholder() {
  const { t } = useI18n();
  const hiddenText = "rounded-ui-rect bg-sam-surface-muted text-transparent [box-decoration-break:clone] select-none";
  return (
    <div className="flex min-h-0 flex-1 flex-col px-4 py-8" data-cm-guest-intro-placeholder="" aria-hidden>
      <div className={`${PHILIFE_FB_CARD_CLASS} sam-card__body flex flex-col items-center px-6 py-12 text-center`}>
        <div className="mb-3 flex h-16 w-16 items-center justify-center rounded-full bg-sam-surface-muted text-sam-primary">
          <Phone className="h-7 w-7" strokeWidth={2.2} />
        </div>
        <h2 className="sam-text-section-title text-sam-fg">
          <span className={hiddenText}>{t("auth_guest_intro_messenger_title")}</span>
        </h2>
        <p className="mt-2 max-w-sm sam-text-body leading-relaxed text-sam-muted">
          <span className={hiddenText}>{t("auth_guest_intro_messenger_body")}</span>
        </p>
        <div className={`${Sam.btn.primary} pointer-events-none mt-6 min-h-11 w-full max-w-xs px-6`}>
          <span className="text-transparent select-none">{t("auth_guest_intro_start_cta")}</span>
        </div>
      </div>
    </div>
  );
}

/**
 * 손님 화면 자리 전체 — 태블릿(768 이상)은 워드마크만 있는 위 막대(§2-I-1) + 안내 카드 자리.
 * 회원 확인 대기(`CommunityMessengerGuestGate`)의 손님 자리·최종 손님 화면과 같은 틀.
 */
export function MessengerGuestScreenPlaceholder() {
  return (
    <>
      <MessengerSplitTopBarGuest />
      <MessengerGuestIntroPlaceholder />
    </>
  );
}

/**
 * telRING 허브 첫 화면 자리 (하단 탭 뼈대·문서 첫 그림·회원 확인 대기·태블릿 Suspense 대체 그림).
 * - 휴대폰: 제목은 그리지 않는다 — 앱 머리글(`AppStickyHeader`)이 누른 프레임부터 그린다(가짜 제목 줄 48px 제거, 감사 T1).
 * - 태블릿(768 이상, CSS 만): 실제와 같은 틀의 위 막대(s+53, 감사 T2) + 가로 배치 = 왼쪽 목록 칸(clamp 폭·오른쪽 선) + 오른쪽 무늬 바탕(감사 T6).
 * - 손님(쿠키 없음·손님 확정): 손님 안내 카드 자리(감사 T10) + 태블릿 워드마크 막대(§2-I-1 — 최종 손님 화면도 같은 막대).
 */
export function ChatHubFirstFold({ targetPath }: { targetPath: string | null | undefined }) {
  const guest = useChatHubLikelyGuest();
  if (guest) return <MessengerGuestScreenPlaceholder />;
  return (
    <div className="flex w-full min-w-0 flex-col min-[768px]:min-h-[100dvh]" data-chat-hub-first-fold="">
      <div className="hidden min-[768px]:block">
        <MessengerSplitTopBarHubPlaceholder />
      </div>
      <div className="flex min-h-0 w-full min-w-0 flex-1 flex-row">
        <div className={`${MESSENGER_SPLIT_LIST_PANE_BORDER_CLASS} flex shrink-0 flex-col`}>
          <ChatHubListPaneForPath targetPath={targetPath} />
        </div>
        <div className="cm-messenger-wallpaper hidden min-w-0 flex-1 min-[768px]:flex" aria-hidden />
      </div>
    </div>
  );
}

/**
 * 거래·주문 채팅 목록 줄 자리 — 목록 화면 자체 대기(`DomainTradeListCanaryGate`·`DomainStoreOrderCustomerListCanaryGate`)와 같은 줄.
 * 거래 84px(글줄 3) · 주문 72px(글줄 2).
 */
export function PillarListPendingRows({ pillar, count = 6 }: { pillar: "trade" | "delivery"; count?: number }) {
  const trade = pillar === "trade";
  return (
    <>
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className={`flex ${trade ? "h-[84px]" : "h-[72px]"} items-center gap-3 px-4`}
          data-domain-list-row-skeleton="1"
        >
          <div className="h-12 w-12 shrink-0 rounded-[var(--cm-chat-photo-radius,18px)] bg-sam-muted/20" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="h-3 w-2/5 rounded bg-sam-muted/20" />
            <div className="h-3 w-3/5 rounded bg-sam-muted/15" />
            {trade ? <div className="h-3 w-4/5 rounded bg-sam-muted/10" /> : null}
          </div>
        </div>
      ))}
    </>
  );
}

/**
 * 거래·주문 채팅 화면 첫 화면 자리 — `loading.tsx`·`page.tsx` Suspense 대체 그림이 쓴다(감사 T12).
 * 목록 화면 자체 대기와 같은 틀(흰 바탕 · 탭 줄 43 · 같은 목록 줄) — 탭 이름 자리만 회색 막대.
 */
export function PillarChatListPendingFold({
  pillar,
  routeLoading = false,
}: {
  pillar: "trade" | "delivery";
  /** `loading.tsx` 표식(기존 계약 `loading-shell`) */
  routeLoading?: boolean;
}) {
  const marker =
    pillar === "trade"
      ? { "data-domain-trade-list": routeLoading ? "loading-shell" : "pending-fold" }
      : { "data-domain-so-customer-list": routeLoading ? "loading-shell" : "pending-fold" };
  return (
    <div {...marker} className="flex h-full min-h-0 flex-col bg-white" data-cm-pillar-pending-fold={pillar} aria-busy="true">
      <ChatPillarTabsPlaceholder variant={pillar} />
      <div className="min-h-0 flex-1 overflow-hidden">
        <PillarListPendingRows pillar={pillar} />
      </div>
    </div>
  );
}
