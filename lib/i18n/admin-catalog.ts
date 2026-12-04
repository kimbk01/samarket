/**
 * 어드민 전용 문구 묶음 — D 단계 (Owner 「정해진 설계안 순서대로」 2026-11-10, `docs/audit/app-tab-navigation-root-cause-design-2026-11-10.md` §1-D).
 *
 * 원인(실측): 어드민 문구(키 약 1만 8천 개·약 1.8MB)가 회원 화면 공용 문구 묶음에 들어 있어, 모든 회원 화면이 매 문서마다 받아서
 * 해석했다(문구 묶음 하나 실행에 Samsung M15 0.27초·Xiaomi 0.50초).
 *
 * 이 모듈을 불러오는 곳(= 어드민 문구가 필요한 곳)만 어드민 문구를 갖는다:
 * - 서버: `lib/i18n/messages.ts` 가 서버에서만(`typeof window === "undefined"`) 불러온다 — API·서버 렌더 문구 그대로.
 * - 어드민 화면: `components/admin/AdminShell.tsx`·`AdminAccessDeniedPanel.tsx` 가 불러온다.
 * - 회원 화면에서 혹시 빠진 키를 찾으면 `messages.ts` 가 이 모듈을 늦게 불러와 등록하고 화면을 다시 그리게 한다(안전장치).
 * 회원 화면이 쓰는 키는 `catalog/admin-member-shared.ts` 에 있다(계약 테스트 `admin-catalog-member-split.test.ts`).
 */
import { adminMessages } from "./catalog/admin";
import { adminNotifS1CoreMessages } from "./catalog/admin-notif-s1-core";
import { adminNotifS1HistoryMessages } from "./catalog/admin-notif-s1-history";
import { adminNotifS1AutoMessages } from "./catalog/admin-notif-s1-auto";
import { adminNotifS1SoundsMessages } from "./catalog/admin-notif-s1-sounds";
import { adminOsLaunchMessages } from "./catalog/admin-os-launch";
import { adminFinanceSsot19Messages } from "./catalog/admin-finance-ssot19";
import { adminFinanceArchiveMessages } from "./catalog/admin-finance-archive";
import { adminFinanceSettlementMessages } from "./catalog/admin-finance-settlement";
import { adminLaunchIntroMessages } from "./catalog/admin-launch-intro";
import { adminPlatformPromotionNotificationsMessages } from "./catalog/admin-platform-promotion-notifications";
import { adminDeployMessages } from "./catalog/admin-deploy";
import { adminBoostPricesMessages } from "./catalog/admin-boost-prices";
import { adminTradeSoldWindowMessages } from "./catalog/admin-trade-sold-window";
import { adminTradeMarketV2AMessages } from "./catalog/admin-trade-market-v2-a";
import { adminTradeMarketV2BMessages } from "./catalog/admin-trade-market-v2-b";
import { adminTradeMarketV2CMessages } from "./catalog/admin-trade-market-v2-c";
import { adminTradeMarketV2DMessages } from "./catalog/admin-trade-market-v2-d";
import { adminTradeMarketV2EMessages } from "./catalog/admin-trade-market-v2-e";
import { adminTradeMarketV2FMessages } from "./catalog/admin-trade-market-v2-f";
import { adminHomeV2Messages } from "./catalog/admin-home-v2";
import { adminTradeMarketV2GMessages } from "./catalog/admin-trade-market-v2-g";
import { adminTradeMarketV2HMessages } from "./catalog/admin-trade-market-v2-h";
import { adminLegalConsentMessages } from "./catalog/admin-legal-consent";
import { adminPermissionsLabelsMessages } from "./catalog/admin-permissions-labels";
import { adminDeliveryOpsUxMessages } from "./catalog/admin-delivery-ops-ux";
import { adminIaR1Messages } from "./catalog/admin-ia-r1";
import { adminDashboardChatTabMessages } from "./catalog/admin-dashboard-chat-tab";
import { adminChatR1CMessages } from "./catalog/admin-chat-r1-pages";
import { adminTelringSsotMessages } from "./catalog/admin-telring-ssot";
import { adminChatR1BMessages } from "./catalog/admin-chat-r1-data";
import { adminChatR1AMessages } from "./catalog/admin-chat-r1-access";
import { adminDeliveryR4DMessages } from "./catalog/admin-delivery-r4-field-monitoring";
import { adminDeliveryR4CMessages } from "./catalog/admin-delivery-r4-fees-settings";
import { adminDeliveryR4BMessages } from "./catalog/admin-delivery-r4-orders";
import { adminDeliveryR4AMessages } from "./catalog/admin-delivery-r4-stores";
import { adminCommunityR4Messages } from "./catalog/admin-community-r4";
import { adminTradeAdminMessages } from "./catalog/admin-trade-admin";
import { adminShellFrameMessages } from "./catalog/admin-shell-frame";
import { adminDashboardV4Messages } from "./catalog/admin-dashboard-v4";
import { adminF3MypageToolsMessages } from "./catalog/admin-f3-mypage-tools";
import { adminMenuJAmd5Messages } from "./catalog/admin-menu-j-amd-5";
import { adminTechInfoMessages } from "./catalog/admin-tech-info";
import { homeHubAdminMessages } from "./catalog/home-hub-admin";
import { adminMemberIdV3Messages } from "./catalog/admin-member-id-v3";
import { adminStorePartnerAgreementsMessages } from "./catalog/admin-store-partner-agreements";
import { adminDeliveryLaunchMessages } from "./catalog/admin-delivery-launch";
import { adminFeeReliefMessages } from "./catalog/admin-fee-relief";
import { adminApiAuditNotesMessages } from "./catalog/admin-api-audit-notes";
import { adminAuditS5bMessages } from "./catalog/admin-audit-s5b";
import { adminAuditS7Messages } from "./catalog/admin-audit-s7";
import { adminAuditS7SharedMessages } from "./catalog/admin-audit-s7-shared";
import { adminRv2UiTextMessages } from "./catalog/admin-rv2-ui-text";
import { adminAuditS7MembersMessages } from "./catalog/admin-audit-s7-members";
import { adminAuditS7DeliveryMessages } from "./catalog/admin-audit-s7-delivery";
import { adminAuditS7OpsMessages } from "./catalog/admin-audit-s7-ops";
import { adminDipickV2StoresMessages } from "./catalog/admin-dipick-v2-stores";
import { adminDipickV2OrdersMessages } from "./catalog/admin-dipick-v2-orders";
import { adminDipickV2FeesMessages } from "./catalog/admin-dipick-v2-fees";
import { adminDipickFinalAMessages } from "./catalog/admin-dipick-final-a";
import { adminDipickFinalBMessages } from "./catalog/admin-dipick-final-b";
import { adminDipickFinalCMessages } from "./catalog/admin-dipick-final-c";
import { adminDipickFinalDMessages } from "./catalog/admin-dipick-final-d";
import { adminFinanceConsistencyMessages } from "./catalog/admin-finance-consistency";
import { adminMessengerContactsMessages } from "./catalog/admin-messenger-contacts";
import { adminActionQueueMessages } from "./catalog/admin-action-queue";
import { adminMoimMessages } from "./catalog/admin-moim";
import { adminUsersAddressMessages } from "./catalog/admin-users-address";
import { adminTradeRadiusMessages } from "./catalog/admin-trade-radius";
import { adminDeliveryAdsStage3Messages } from "./catalog/admin-delivery-ads-stage3";
import { adminConsoleCoreMessages } from "./catalog/admin-console-core";
import { copyAdminMessages } from "./catalog/copy-admin";
import { copyAdminL25JsxAMessages } from "./catalog/copy-admin-l25-jsx-a";
import { copyAdminL25JsxBMessages } from "./catalog/copy-admin-l25-jsx-b";
import { copyAdminL25CommunityAMessages } from "./catalog/copy-admin-l25-community-a";
import { copyAdminL25CommunityBMessages } from "./catalog/copy-admin-l25-community-b";
import { copyAdminL25TradeMessages } from "./catalog/copy-admin-l25-trade";
import { copyAdminL25MiscMessages } from "./catalog/copy-admin-l25-misc";
import { copyAdminL25LibMessages } from "./catalog/copy-admin-l25-lib";
import { copyAdminL25AdsMessages } from "./catalog/copy-admin-l25-ads";
import { copyAdminL25OpsMessages } from "./catalog/copy-admin-l25-ops";
import { copyAdminB4StoresMessages } from "./catalog/copy-admin-b4-stores";
import { copyAdminB4AdsMessages } from "./catalog/copy-admin-b4-ads";
import { copyAdminB4CommunityMessages } from "./catalog/copy-admin-b4-community";
import { copyAdminInfoShareScopeAMessages } from "./catalog/copy-admin-info-share-scope-a";
import { copyAdminAdsScopeS6Messages } from "./catalog/copy-admin-ads-scope-s6";
import { copyAdminInfoShareScopeBMessages } from "./catalog/copy-admin-info-share-scope-b";
import { copyAdminInfoShareScopeMMessages } from "./catalog/copy-admin-info-share-scope-m";
import { copyAdminInfoShareScopeCMessages } from "./catalog/copy-admin-info-share-scope-c";
import { copyAdminInfoShareScopeDMessages } from "./catalog/copy-admin-info-share-scope-d";
import { copyAdminInfoShareScopeEMessages } from "./catalog/copy-admin-info-share-scope-e";
import { copyAdminInfoShareScopeFMessages } from "./catalog/copy-admin-info-share-scope-f";
import { copyAdminInfoShareScopeGMessages } from "./catalog/copy-admin-info-share-scope-g";
import { copyAdminInfoShareScopeHMessages } from "./catalog/copy-admin-info-share-scope-h";
import { copyAdminInfoShareScopeIMessages } from "./catalog/copy-admin-info-share-scope-i";
import { copyAdminInfoShareScopeJMessages } from "./catalog/copy-admin-info-share-scope-j";
import { copyAdminInfoShareScopeKMessages } from "./catalog/copy-admin-info-share-scope-k";
import { copyAdminInfoShareScopeNMessages } from "./catalog/copy-admin-info-share-scope-n";
import { copyAdminInfoShareScopeLMessages } from "./catalog/copy-admin-info-share-scope-l";
import { copyAdminInfoShareScopePMessages } from "./catalog/copy-admin-info-share-scope-p";
import { copyAdminB4CoreMessages } from "./catalog/copy-admin-b4-core";
import { copyAdminB4OrdersMessages } from "./catalog/copy-admin-b4-orders";
import { copyAdminB4FinanceMessages } from "./catalog/copy-admin-b4-finance";
import { copyAdminB4Ops1Messages } from "./catalog/copy-admin-b4-ops1";
import { copyAdminB4Ops2Messages } from "./catalog/copy-admin-b4-ops2";
import { registerExtraMessages } from "./messages";

const ADMIN_KO = {
  ...adminMessages.ko,
  ...adminOsLaunchMessages.ko,
  ...adminFinanceSsot19Messages.ko,
  ...adminFinanceArchiveMessages.ko,
  ...adminFinanceSettlementMessages.ko,
  ...adminLaunchIntroMessages.ko,
  ...adminPlatformPromotionNotificationsMessages.ko,
  ...adminDeployMessages.ko,
  ...adminBoostPricesMessages.ko,
  ...adminTradeSoldWindowMessages.ko,
  ...adminTradeMarketV2AMessages.ko,
  ...adminTradeMarketV2BMessages.ko,
  ...adminTradeMarketV2CMessages.ko,
  ...adminTradeMarketV2DMessages.ko,
  ...adminTradeMarketV2EMessages.ko,
  ...adminTradeMarketV2FMessages.ko,
  ...adminHomeV2Messages.ko,
  ...adminTradeMarketV2GMessages.ko,
  ...adminTradeMarketV2HMessages.ko,
  ...adminLegalConsentMessages.ko,
  ...adminPermissionsLabelsMessages.ko,
  ...adminDeliveryOpsUxMessages.ko,
  ...adminIaR1Messages.ko,
  ...adminDashboardChatTabMessages.ko,
  ...adminChatR1CMessages.ko,
  ...adminTelringSsotMessages.ko,
  ...adminChatR1BMessages.ko,
  ...adminChatR1AMessages.ko,
  ...adminDeliveryR4DMessages.ko,
  ...adminDeliveryR4CMessages.ko,
  ...adminDeliveryR4BMessages.ko,
  ...adminDeliveryR4AMessages.ko,
  ...adminCommunityR4Messages.ko,
  ...adminTradeAdminMessages.ko,
  ...adminShellFrameMessages.ko,
  ...adminDashboardV4Messages.ko,
  ...adminF3MypageToolsMessages.ko,
  ...adminMenuJAmd5Messages.ko,
  ...adminTechInfoMessages.ko,
  ...homeHubAdminMessages.ko,
  ...adminMemberIdV3Messages.ko,
  ...adminStorePartnerAgreementsMessages.ko,
  ...adminDeliveryLaunchMessages.ko,
  ...adminFeeReliefMessages.ko,
  ...adminApiAuditNotesMessages.ko,
  ...adminAuditS5bMessages.ko,
  ...adminAuditS7Messages.ko,
  ...adminAuditS7SharedMessages.ko,
  ...adminRv2UiTextMessages.ko,
  ...adminAuditS7MembersMessages.ko,
  ...adminAuditS7DeliveryMessages.ko,
  ...adminAuditS7OpsMessages.ko,
  ...adminDipickV2StoresMessages.ko,
  ...adminDipickV2OrdersMessages.ko,
  ...adminDipickV2FeesMessages.ko,
  ...adminDipickFinalAMessages.ko,
  ...adminDipickFinalBMessages.ko,
  ...adminDipickFinalCMessages.ko,
  ...adminDipickFinalDMessages.ko,
  ...adminFinanceConsistencyMessages.ko,
  ...adminMessengerContactsMessages.ko,
  ...adminActionQueueMessages.ko,
  ...adminMoimMessages.ko,
  ...adminUsersAddressMessages.ko,
  ...adminTradeRadiusMessages.ko,
  ...adminDeliveryAdsStage3Messages.ko,
  ...adminConsoleCoreMessages.ko,
  ...copyAdminMessages.ko,
  ...adminNotifS1CoreMessages.ko,
  ...adminNotifS1HistoryMessages.ko,
  ...adminNotifS1AutoMessages.ko,
  ...adminNotifS1SoundsMessages.ko,
  ...copyAdminL25JsxAMessages.ko,
  ...copyAdminL25JsxBMessages.ko,
  ...copyAdminL25CommunityAMessages.ko,
  ...copyAdminL25CommunityBMessages.ko,
  ...copyAdminL25TradeMessages.ko,
  ...copyAdminL25MiscMessages.ko,
  ...copyAdminL25LibMessages.ko,
  ...copyAdminL25AdsMessages.ko,
  ...copyAdminL25OpsMessages.ko,
  ...copyAdminB4StoresMessages.ko,
  ...copyAdminB4AdsMessages.ko,
  ...copyAdminB4CommunityMessages.ko,
  ...copyAdminInfoShareScopeAMessages.ko,
  ...copyAdminAdsScopeS6Messages.ko,
  ...copyAdminInfoShareScopeBMessages.ko,
  ...copyAdminInfoShareScopeMMessages.ko,
  ...copyAdminInfoShareScopeCMessages.ko,
  ...copyAdminInfoShareScopeDMessages.ko,
  ...copyAdminInfoShareScopeEMessages.ko,
  ...copyAdminInfoShareScopeFMessages.ko,
  ...copyAdminInfoShareScopeGMessages.ko,
  ...copyAdminInfoShareScopeHMessages.ko,
  ...copyAdminInfoShareScopeIMessages.ko,
  ...copyAdminInfoShareScopeJMessages.ko,
  ...copyAdminInfoShareScopeKMessages.ko,
  ...copyAdminInfoShareScopeNMessages.ko,
  ...copyAdminInfoShareScopeLMessages.ko,
  ...copyAdminInfoShareScopePMessages.ko,
  ...copyAdminB4CoreMessages.ko,
  ...copyAdminB4OrdersMessages.ko,
  ...copyAdminB4FinanceMessages.ko,
  ...copyAdminB4Ops1Messages.ko,
  ...copyAdminB4Ops2Messages.ko,
} as Record<string, string>;

const ADMIN_EN = {
  ...adminMessages.en,
  ...adminOsLaunchMessages.en,
  ...adminFinanceSsot19Messages.en,
  ...adminFinanceArchiveMessages.en,
  ...adminFinanceSettlementMessages.en,
  ...adminLaunchIntroMessages.en,
  ...adminPlatformPromotionNotificationsMessages.en,
  ...adminDeployMessages.en,
  ...adminBoostPricesMessages.en,
  ...adminTradeSoldWindowMessages.en,
  ...adminTradeMarketV2AMessages.en,
  ...adminTradeMarketV2BMessages.en,
  ...adminTradeMarketV2CMessages.en,
  ...adminTradeMarketV2DMessages.en,
  ...adminTradeMarketV2EMessages.en,
  ...adminTradeMarketV2FMessages.en,
  ...adminHomeV2Messages.en,
  ...adminTradeMarketV2GMessages.en,
  ...adminTradeMarketV2HMessages.en,
  ...adminLegalConsentMessages.en,
  ...adminPermissionsLabelsMessages.en,
  ...adminDeliveryOpsUxMessages.en,
  ...adminIaR1Messages.en,
  ...adminDashboardChatTabMessages.en,
  ...adminChatR1CMessages.en,
  ...adminTelringSsotMessages.en,
  ...adminChatR1BMessages.en,
  ...adminChatR1AMessages.en,
  ...adminDeliveryR4DMessages.en,
  ...adminDeliveryR4CMessages.en,
  ...adminDeliveryR4BMessages.en,
  ...adminDeliveryR4AMessages.en,
  ...adminCommunityR4Messages.en,
  ...adminTradeAdminMessages.en,
  ...adminShellFrameMessages.en,
  ...adminDashboardV4Messages.en,
  ...adminF3MypageToolsMessages.en,
  ...adminMenuJAmd5Messages.en,
  ...adminTechInfoMessages.en,
  ...homeHubAdminMessages.en,
  ...adminMemberIdV3Messages.en,
  ...adminStorePartnerAgreementsMessages.en,
  ...adminDeliveryLaunchMessages.en,
  ...adminFeeReliefMessages.en,
  ...adminApiAuditNotesMessages.en,
  ...adminAuditS5bMessages.en,
  ...adminAuditS7Messages.en,
  ...adminAuditS7SharedMessages.en,
  ...adminRv2UiTextMessages.en,
  ...adminAuditS7MembersMessages.en,
  ...adminAuditS7DeliveryMessages.en,
  ...adminAuditS7OpsMessages.en,
  ...adminDipickV2StoresMessages.en,
  ...adminDipickV2OrdersMessages.en,
  ...adminDipickV2FeesMessages.en,
  ...adminDipickFinalAMessages.en,
  ...adminDipickFinalBMessages.en,
  ...adminDipickFinalCMessages.en,
  ...adminDipickFinalDMessages.en,
  ...adminFinanceConsistencyMessages.en,
  ...adminMessengerContactsMessages.en,
  ...adminActionQueueMessages.en,
  ...adminMoimMessages.en,
  ...adminUsersAddressMessages.en,
  ...adminTradeRadiusMessages.en,
  ...adminDeliveryAdsStage3Messages.en,
  ...adminConsoleCoreMessages.en,
  ...copyAdminMessages.en,
  ...copyAdminL25JsxAMessages.en,
  ...copyAdminL25JsxBMessages.en,
  ...copyAdminL25CommunityAMessages.en,
  ...copyAdminL25CommunityBMessages.en,
  ...copyAdminL25TradeMessages.en,
  ...copyAdminL25MiscMessages.en,
  ...copyAdminL25LibMessages.en,
  ...copyAdminL25AdsMessages.en,
  ...copyAdminL25OpsMessages.en,
  ...copyAdminB4StoresMessages.en,
  ...copyAdminB4AdsMessages.en,
  ...copyAdminB4CommunityMessages.en,
  ...copyAdminInfoShareScopeAMessages.en,
  ...copyAdminAdsScopeS6Messages.en,
  ...copyAdminInfoShareScopeBMessages.en,
  ...copyAdminInfoShareScopeMMessages.en,
  ...copyAdminInfoShareScopeCMessages.en,
  ...copyAdminInfoShareScopeDMessages.en,
  ...copyAdminInfoShareScopeEMessages.en,
  ...copyAdminInfoShareScopeFMessages.en,
  ...copyAdminInfoShareScopeGMessages.en,
  ...copyAdminInfoShareScopeHMessages.en,
  ...copyAdminInfoShareScopeIMessages.en,
  ...copyAdminInfoShareScopeJMessages.en,
  ...copyAdminInfoShareScopeKMessages.en,
  ...copyAdminInfoShareScopeNMessages.en,
  ...copyAdminInfoShareScopeLMessages.en,
  ...copyAdminInfoShareScopePMessages.en,
  ...copyAdminB4CoreMessages.en,
  ...copyAdminB4OrdersMessages.en,
  ...copyAdminB4FinanceMessages.en,
  ...copyAdminB4Ops1Messages.en,
  ...copyAdminB4Ops2Messages.en,
  ...adminNotifS1CoreMessages.en,
  ...adminNotifS1HistoryMessages.en,
  ...adminNotifS1AutoMessages.en,
  ...adminNotifS1SoundsMessages.en,
} as Record<string, string>;

registerExtraMessages(ADMIN_KO, ADMIN_EN);

export const ADMIN_CATALOG_KEY_COUNT = Object.keys(ADMIN_KO).length;
