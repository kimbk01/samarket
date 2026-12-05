"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { isCapacitorNativePlatform } from "@/lib/platform/capacitor-native";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { MyScreen } from "@/components/mypage/ds/MyScreen";
import { MyStateView } from "@/components/mypage/ds/MyStateView";
import { LogoutActionTrigger } from "@/components/my/settings/LogoutContent";
import { MyPageAdminMenuEntry } from "@/components/mypage/MyPageAdminMenuEntry";
import { MyInfoMenuSection } from "@/components/mypage/myinfo/MyInfoMenuSection";
import { MyInfoMenuItem } from "@/components/mypage/myinfo/MyInfoMenuItem";
import { renderMypageHomeMenuIcon } from "@/components/mypage/myinfo/myinfo-menu-icon";
import { useDibayShareSheet } from "@/components/share/use-dibay-share-sheet";
import { APP_PRODUCT_DISPLAY_NAME } from "@/lib/brand/app-display-name";
import { DIBAY_APP_ICON_512_PATH, dibayBrandAssetUrl } from "@/lib/brand/brand-asset-paths";
import {
  DIBAY_ANDROID_PLAY_STORE_REVIEW_URL,
  DIBAY_APP_LANDING_PATH,
  DIBAY_IOS_APP_STORE_WRITE_REVIEW_URL,
} from "@/lib/share/app-store-links";
import { resolveAppReviewNativePlatform } from "@/lib/app-review/native-app-review-bridge";
import { buildShareUrl } from "@/lib/share/share-url";
import {
  MyInfoCustomerCenterRow,
  MyInfoHomeLinkRow,
  MyInfoStoreOwnerEntryRow,
  renderAccountItem,
  useCustomerCenterUnreadTotal,
} from "@/components/mypage/myinfo/MyInfoHomeMenuSections";
import { MypageRequiredInfoSummary } from "@/components/mypage/home/MypageRequiredInfoSummary";
import {
  MypageHomeValuesProvider,
  useMypageHomeValuesState,
} from "@/components/mypage/home/mypage-home-values-context";
import { useMypageHomeModel } from "@/hooks/use-mypage-home-model";
import { useClientMembershipState } from "@/hooks/use-client-membership-state";
import { buildMypageAddressesHrefFromPath } from "@/lib/addresses/mypage-addresses-return-to";
import { buildMypageIaCategoryHref, type MypageIaCategory, type MypageIaGroup, type MypageIaRow } from "@/lib/mypage/mypage-ia";
import type { MypageOwnerStoreGateSeed } from "@/lib/my/load-mypage-owner-store-gate-seed";
import type { MypageAdminMenuSeed } from "@/lib/my/load-mypage-admin-menu-seed";
import { MYPAGE_HOME_MENU_FLOW_CLASS } from "@/lib/ui/mypage-responsive-breakpoints";

type Seeds = {
  ownerStoreGateSeed?: MypageOwnerStoreGateSeed | null;
  adminMenuSeed?: MypageAdminMenuSeed | null;
};

export const MYPAGE_PC_LOGIN_HREF = "/mypage/section/settings/pc-login";

/** PC QR 로그인 행 — 디바이 휴대폰 앱에서만 (PC·모바일 웹에서는 찍을 수 없으므로 숨김) */
function PcLoginIaRow({ first }: { first: boolean }) {
  const [isApp, setIsApp] = useState(false);
  useEffect(() => {
    setIsApp(isCapacitorNativePlatform());
  }, []);
  if (!isApp) return null;
  return (
    <MyInfoHomeLinkRow
      first={first}
      item={{ href: MYPAGE_PC_LOGIN_HREF, titleKey: "mypage_mnav_settings_pc_login", icon: "shield" }}
    />
  );
}

/** 「dibaY 공유하기」 — 앱 소개·설치 페이지를 통합 공유 시트로 (Owner G-1 2026-11-14) */
function ShareAppIaRow({ first }: { first: boolean }) {
  const { t } = useI18n();
  const { openShare, shareSheet } = useDibayShareSheet();
  return (
    <>
      <MyInfoMenuItem
        first={first}
        href={DIBAY_APP_LANDING_PATH}
        title={t("share_app_row")}
        icon={renderMypageHomeMenuIcon("share")}
        onPress={() =>
          openShare({
            url: buildShareUrl({ kind: "app" }),
            previewTitle: APP_PRODUCT_DISPLAY_NAME,
            previewSubtitle: t("share_app_desc"),
            previewImageUrl: dibayBrandAssetUrl(DIBAY_APP_ICON_512_PATH),
            shareText: t("share_app_desc"),
          })
        }
      />
      {shareSheet}
    </>
  );
}

/**
 * 「dibaY 평가하기」 — 스토어 리뷰 쓰기 화면으로 이동 (Owner 2026-12-05 · 설계 app-store-review-prompt §4-6).
 * 리뷰 플러그인이 있는 설치 앱에서만 보인다(웹·구 바이너리 숨김). 리뷰 카드를 띄우지 않는다(Google 규정: 버튼 → 스토어 페이지).
 */
function RateAppIaRow({ first }: { first: boolean }) {
  const { t } = useI18n();
  const [platform, setPlatform] = useState<"android" | "ios" | null>(null);
  useEffect(() => {
    setPlatform(resolveAppReviewNativePlatform());
  }, []);
  if (!platform) return null;
  const storeUrl = platform === "ios" ? DIBAY_IOS_APP_STORE_WRITE_REVIEW_URL : DIBAY_ANDROID_PLAY_STORE_REVIEW_URL;
  return (
    <MyInfoMenuItem
      first={first}
      href={storeUrl}
      title={t("rate_app_row")}
      icon={renderMypageHomeMenuIcon("star")}
      onPress={() => {
        window.open(storeUrl, "_system");
      }}
    />
  );
}

function IaRow({
  row,
  index,
  addressesHref,
  ccUnread,
  ownerStoreGateSeed,
}: {
  row: MypageIaRow;
  index: number;
  addressesHref: string;
  ccUnread: number;
} & Seeds) {
  const { safeT } = useI18n();
  const first = index === 0;
  if (!("kind" in row) || row.kind === undefined || row.kind === "link") {
    return <MyInfoHomeLinkRow first={first} item={row as Extract<MypageIaRow, { href: string }>} />;
  }
  switch (row.kind) {
    case "addresses":
    case "language-toggle":
      return renderAccountItem(row, index, addressesHref);
    case "store-owner-entry":
      return (
        <MyInfoStoreOwnerEntryRow
          first={first}
          ownerStoreGate={ownerStoreGateSeed?.ownerStoreGate}
          ownerStoreGateFirstId={ownerStoreGateSeed?.ownerStoreGateFirstId}
        />
      );
    case "customer-center":
      return <MyInfoCustomerCenterRow first={first} unread={ccUnread} />;
    case "logout":
      return (
        <LogoutActionTrigger
          variant="menu_row"
          surface="card"
          label={safeT("mypage_hub_logout")}
        />
      );
    case "admin":
      return null;
    case "pc-login":
      return <PcLoginIaRow first={first} />;
    case "share-app":
      return <ShareAppIaRow first={first} />;
    case "rate-app":
      return <RateAppIaRow first={first} />;
    default:
      return null;
  }
}

function IaGroup({
  group,
  addressesHref,
  ccUnread,
  ownerStoreGateSeed,
}: { group: MypageIaGroup; addressesHref: string; ccUnread: number } & Seeds) {
  const { safeT } = useI18n();
  const rows = group.rows.filter((r) => !("kind" in r) || r.kind !== "admin");
  return (
    <MyInfoMenuSection title={group.titleKey ? safeT(group.titleKey) : undefined}>
      {rows.map((row, index) => (
        <IaRow
          key={"href" in row ? row.href : `${row.kind}:${index}`}
          row={row}
          index={index}
          addressesHref={addressesHref}
          ccUnread={ccUnread}
          ownerStoreGateSeed={ownerStoreGateSeed}
        />
      ))}
    </MyInfoMenuSection>
  );
}

function AccountRequiredInfo() {
  const { projection, refresh, loadFailed } = useMypageHomeModel(true);
  return (
    <MypageRequiredInfoSummary
      projection={projection}
      onProfileRefresh={() => void refresh()}
      loadFailed={loadFailed}
      returnTo={buildMypageIaCategoryHref("account")}
    />
  );
}

function hasAdminRow(category: MypageIaCategory): boolean {
  return category.groups.some((g) => g.rows.some((r) => "kind" in r && r.kind === "admin"));
}

/**
 * L1 분류 화면 `/mypage/section/{분류}` — 분류 행만 1열로 (스크롤로 찾지 않음).
 * 뒤로 = 내정보 홈. 하단 탭 보임(L1). 행 값은 홈과 같은 요약 1회.
 */
export function MyInfoIaCategoryScreen({
  category,
  ownerStoreGateSeed = null,
  adminMenuSeed = null,
}: { category: MypageIaCategory } & Seeds) {
  const { safeT } = useI18n();
  const pathname = usePathname() ?? "";
  const membership = useClientMembershipState("mypage-ia-category");
  const treatAsMember = membership.status === "member"; /* 회원 상태 하나로 — 캐시가 이미 회원이면 첫 화면부터 member(보충 읽기 삭제 · 관심이웃 전체 수정 설계 v2 §6) */
  const values = useMypageHomeValuesState(treatAsMember);
  const ccUnread = useCustomerCenterUnreadTotal();
  const addressesHref = buildMypageAddressesHrefFromPath(pathname, "");
  const title = safeT(category.titleKey);

  if (!treatAsMember) {
    return (
      <MyScreen title={title} backHref="/mypage" template="hub">
        {/* 비로그인은 `MypageGuestGate`(내정보 layout)가 로그인 화면으로 보낸다 — 여기는 확인 중 표시만 */}
        <MyStateView kind="loading" template="list" rows={4} />
      </MyScreen>
    );
  }

  return (
    <MyScreen title={title} backHref="/mypage" template="hub">
      <MypageHomeValuesProvider value={values}>
        <div className={MYPAGE_HOME_MENU_FLOW_CLASS} data-mypage-ia-category={category.id}>
          {category.showRequiredInfo ? <AccountRequiredInfo /> : null}
          {category.groups.map((group, i) => (
            <IaGroup
              key={group.titleKey ?? `g${i}`}
              group={group}
              addressesHref={addressesHref}
              ccUnread={ccUnread}
              ownerStoreGateSeed={ownerStoreGateSeed}
            />
          ))}
          {hasAdminRow(category) ? <MyPageAdminMenuEntry homeCard serverSeed={adminMenuSeed} /> : null}
        </div>
      </MypageHomeValuesProvider>
    </MyScreen>
  );
}
