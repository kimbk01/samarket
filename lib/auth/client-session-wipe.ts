"use client";

/**
 * 로그아웃·계정 전환·재로그인 직전 클라이언트 세션 완전 분리.
 * 제품 코드는 이 모듈의 `wipeClientSessionState` 만 호출한다.
 */

import {
  invalidateAppBootAll,
  invalidateAppBootForAuthUpgrade,
} from "@/components/app/AppBootProvider";
import { flushAndroidAuthCookies } from "@/lib/auth/android-cookie-durability.client";
import { clearTradeChatRoomClientCache } from "@/lib/chat/createOrGetChatRoom";
import { clearBootstrapCache } from "@/lib/community-messenger/bootstrap-cache";
import { resetMessengerNotificationSurfacesAfterSignOut } from "@/lib/community-messenger/notifications/messenger-notification-surfaces-reset";
import { clearAllRoomSnapshotCaches } from "@/lib/community-messenger/room-snapshot-cache";
import { resetMessengerRealtimeStore } from "@/lib/community-messenger/stores/messenger-realtime-store";
import { resetMessengerNotificationStore } from "@/lib/community-messenger/stores/useNotificationStore";
import { useCallStore } from "@/lib/community-messenger/stores/useCallStore";
import { clearAuthSessionClientCache } from "@/lib/auth/fetch-auth-session-client";
import { dispatchTestAuthChanged } from "@/lib/auth/test-auth-store";
import { setSupabaseProfileCache } from "@/lib/auth/supabase-profile-cache";
import { invalidateMeProfileDedupedCache } from "@/lib/profile/fetch-me-profile-deduped";
import { invalidateAddressDefaultsSnapshotCache } from "@/lib/addresses/fetch-address-defaults-client";
import { invalidateMeAddressesListClientCache } from "@/lib/addresses/address-list-client-cache";
import { invalidateClientMembershipResolveFlight } from "@/lib/auth/resolve-client-profile-session";
import { closeAllServiceWorkerNotifications } from "@/lib/push/push-manager";
import { clearUserSettingsClientCache } from "@/lib/settings/user-settings-store";
import { clearCommerceCartStorage } from "@/lib/stores/store-commerce-cart-storage";
import { wipeDeliveryPrivateClientCaches } from "@/lib/stores/store-delivery-api-client";
import { getSupabaseClient } from "@/lib/supabase/client";
import { runSingleFlight } from "@/lib/http/run-single-flight";
import { teardownCommunityMessengerCallOnAuthExit } from "@/lib/community-messenger/call-logout-teardown";
import { resetSignupGateSessionFlags } from "@/lib/auth/signup-gate-session";
import { invalidateMandatoryAddressGateClientCache } from "@/lib/addresses/mandatory-address-gate-client";
import { invalidateRegistrationPending } from "@/lib/auth/registration-pending-state.client";
import { clearPendingAuthActions } from "@/lib/auth/require-auth-action";
import { pruneAccountShapeMemoriesToGuest } from "@/lib/home/account-shape-memory-keys";
import { clearLoginBootstrapSnapshot } from "@/lib/auth/login-bootstrap-cache";
import { CLIENT_INSTANCE_PERSISTENT_KEYS, clearBoundAuthUserId, getBoundAuthUserId } from "@/lib/auth/client-instance-id";
import { deleteTradeWriteDraftPhotoDatabase } from "@/lib/posts/trade-write-draft-photo-store";
import {
  DIBAY_DEVICE_PERSISTENT_STORAGE_KEYS,
  isDibayDevicePersistentKey,
  listUserScopedStorageKeysForUser,
} from "@/lib/auth/dibay-session-policy";
import { clearAllLocalRoomSnapshots } from "@/lib/community-messenger/local-store/roomSnapshotDb";
import { resetMessengerUIStore } from "@/lib/community-messenger/stores/useMessengerUIStore";
import { resetMessengerPresenceStore } from "@/lib/community-messenger/stores/useMessengerPresenceStore";
import { resetMessengerTypingStore } from "@/lib/community-messenger/stores/useMessengerTypingStore";
import { resetMessengerRoomReaderStateStore } from "@/lib/community-messenger/notifications/messenger-room-reader-state-store";
import { clearMessengerRoomUnreadFactsForAuthEpoch } from "@/lib/community-messenger/unread/messenger-room-unread-authority";
import { clearDomainListProjectionsForAuthEpoch } from "@/lib/chat-domain/list/domain-list-writers";
import { invalidateHomePostsCache } from "@/lib/posts/getPostsForHome";
import { clearAllPhilifeFeedPersistentCaches } from "@/lib/community/philife-feed-session-cache";
import { invalidatePhilifeNeighborhoodTopicOptionsCache } from "@/lib/philife/fetch-neighborhood-topic-options-client";
import { resetAuthExitNavigateGuard } from "@/lib/auth/auth-exit-guard";
import {
  clearBrowserCacheStorageBestEffort,
  invalidateAuthExitClientCaches,
} from "@/lib/auth/invalidate-auth-exit-client-caches";
import {
  markTradeMarketplaceGuestAllAfterAuthExit,
  markTradeMarketplaceMemberBrowseReseed,
} from "@/lib/trade/location/trade-marketplace-auth-transition-browse";
import { clearGuestAuthState } from "@/lib/auth/guest-auth-state";
import { revokeNativeKakaoSessionIfAvailable } from "@/lib/auth/native/native-kakao-auth-plugin";
import { revokeNativeGoogleSessionIfAvailable } from "@/lib/auth/native/native-google-auth-plugin";
import { disconnectNativeDevicesOnAccountSwitch } from "@/lib/push/disconnect-native-devices-for-logout-client";
import { resetNotificationBadgeCountForAuthEpoch } from "@/lib/notifications/notification-badge-count-store";
import { resetNotificationSoundRuntimeForAuthEpoch } from "@/lib/notifications/notification-sound-decision";
import { resetProjectionAuthorityForAuthEpoch } from "@/lib/notifications/projection-authority";
import { resetDomainBadgeSurfaceForAuthEpoch } from "@/lib/messenger/contracts/domain-badge-surface-store";
import { resetOwnerHubBadgeStoreForAuthEpoch } from "@/lib/chats/owner-hub-badge-store";
import { resetAdminClientStateForAuthChange } from "@/lib/admin-auth/admin-me-context";
import { writeOwnerActiveStoreIdToSession } from "@/lib/delivery/owner/resolve-owner-active-store";
import { resetMessengerBottomChatUnreadForAuthEpoch } from "@/lib/notifications/messenger-bottom-chat-unread-projection";
import { clearMessengerAttachmentRecent } from "@/lib/community-messenger/attachment/messenger-attachment-recent-store";
import { clearMessengerFailedTextSends } from "@/lib/community-messenger/room/messenger-failed-text-store";
import { clearLastRunSnapshot } from "@/lib/startup/last-run-snapshot";
import { clearMoimRoomOwnerCacheForAuthChange } from "@/lib/moim/use-moim-room-owner";

export type ClientSessionWipeReason = "user_logout" | "account_switched" | "pre_login_bootstrap";

export const POST_LOGOUT_BFCACHE_GUARD_KEY = "samarket:post_logout_guard";

const WIPE_SINGLE_FLIGHT_KEY = "client-session-wipe";
const EXPLICIT_LOGOUT_WIPE_SKIP_MS = 3_000;

let explicitLogoutWipeAt = 0;

const LOCAL_STORAGE_KEEP_KEYS = new Set<string>([
  ...DIBAY_DEVICE_PERSISTENT_STORAGE_KEYS,
  ...CLIENT_INSTANCE_PERSISTENT_KEYS,
]);

function clearEphemeralLocalStorage(options?: { exceptUserId?: string | null }): void {
  if (typeof window === "undefined") return;
  try {
    /** 계정별 화면 모양 기억은 손님 칸만 남긴다(키는 아래 유지 목록 — 계정 id·활동 표시는 지움) */
    pruneAccountShapeMemoriesToGuest(localStorage);
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || LOCAL_STORAGE_KEEP_KEYS.has(key) || isDibayDevicePersistentKey(key)) continue;
      keysToRemove.push(key);
    }
    for (const key of keysToRemove) {
      localStorage.removeItem(key);
    }
    const exceptUserId = String(options?.exceptUserId ?? "").trim();
    if (exceptUserId) {
      for (const key of listUserScopedStorageKeysForUser(exceptUserId, localStorage)) {
        if (!LOCAL_STORAGE_KEEP_KEYS.has(key)) localStorage.removeItem(key);
      }
    }
  } catch {
    /* private mode · quota */
  }
}

/** account switch — 이전 user id scoped key 만 삭제 */
export function wipeUserScopedStorage(previousUserId: string): void {
  if (typeof window === "undefined") return;
  const uid = String(previousUserId ?? "").trim();
  if (!uid) return;
  try {
    for (const key of listUserScopedStorageKeysForUser(uid, localStorage)) {
      localStorage.removeItem(key);
    }
  } catch {
    /* ignore */
  }
}

export function wipeAllExceptDevicePrefs(): void {
  clearEphemeralLocalStorage();
}

function clearEphemeralSessionStorage(options: { setPostLogoutGuard: boolean }): void {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.clear();
    if (options.setPostLogoutGuard) {
      sessionStorage.setItem(POST_LOGOUT_BFCACHE_GUARD_KEY, "1");
    }
  } catch {
    /* ignore */
  }
}

function resetInMemoryClientStores(): void {
  resetMessengerRealtimeStore();
  try {
    useCallStore.getState().resetCall();
  } catch {
    /* ignore */
  }
  resetMessengerNotificationStore();
  resetMessengerUIStore();
  resetMessengerPresenceStore();
  resetMessengerTypingStore();
  resetMessengerRoomReaderStateStore();
  /** CHAT-04 — prior-user unread recount inputs must not survive SPA account switch. */
  clearMessengerRoomUnreadFactsForAuthEpoch();
  clearDomainListProjectionsForAuthEpoch();
  clearAllRoomSnapshotCaches();
  clearTradeChatRoomClientCache();
  clearCommerceCartStorage();
  clearUserSettingsClientCache();
  invalidateHomePostsCache();
  clearAllPhilifeFeedPersistentCaches();
  invalidatePhilifeNeighborhoodTopicOptionsCache();
  clearPendingAuthActions();
  clearLoginBootstrapSnapshot();
  /** AD-08 — 이전 사용자 admin `/me` 스냅샷·admin GET 캐시(`admin-fetch:*`·`admin:*`) 잔존 금지. */
  resetAdminClientStateForAuthChange();
  /** 이전 회원의 활성 매장 선택(sessionStorage + 쿠키) — 다음 회원에게 남기지 않는다 */
  writeOwnerActiveStoreIdToSession(null);
  /** P0-D — 이전 계정의 메신저 최근 사진(File·blob URL) 폐기 */
  clearMessengerAttachmentRecent();
  /** P1 — 이전 계정의 메신저 실패 글(재전송 대기) 보관 폐기 */
  clearMessengerFailedTextSends();
  /** 모임 R5 A13 — 이전 계정의 모임 방 판정(역할·권한·모임 상태)·실패·대기 폐기 */
  clearMoimRoomOwnerCacheForAuthChange();
}

function resetAddressClientCaches(): void {
  invalidateAddressDefaultsSnapshotCache();
  invalidateMeAddressesListClientCache();
  invalidateClientMembershipResolveFlight();
}

function resetAuthClientCaches(previousUserId?: string | null): void {
  /**
   * P3-b2 LOCK — Auth Epoch Reset order (before new ensureAppBoot):
   * 1) cancel Boot background arms
   * 2) Badge store epoch bump + discard prior inflight
   * 3) Projection Authority wipe
   * 4) Owner Hub epoch bump + local surface clear (no network)
   * 5) remaining auth/boot caches
   */
  invalidateAppBootAll();
  resetNotificationBadgeCountForAuthEpoch();
  resetDomainBadgeSurfaceForAuthEpoch();
  resetProjectionAuthorityForAuthEpoch();
  resetOwnerHubBadgeStoreForAuthEpoch();
  // B-07②: 하단 「메신저」 탭 모듈값 — 계정 전환 시 이전 사용자 숫자 잔존 방지.
  resetMessengerBottomChatUnreadForAuthEpoch();
  resetMessengerNotificationSurfacesAfterSignOut();
  resetNotificationSoundRuntimeForAuthEpoch();
  setSupabaseProfileCache(null);
  invalidateMeProfileDedupedCache();
  clearAuthSessionClientCache();
  clearBootstrapCache({ authExit: true });
  resetAddressClientCaches();
  invalidateAuthExitClientCaches(previousUserId);
}

function shouldClearBrowserCacheStorage(reason: ClientSessionWipeReason): boolean {
  return reason === "user_logout" || reason === "account_switched";
}

/** cold boot·세션 없음 — storage/realtime wipe 없이 auth·boot 캐시만 정리 */
export function syncSignedOutClientCaches(): void {
  if (typeof window === "undefined") return;
  resetAuthClientCaches();
  resetSignupGateSessionFlags();
  dispatchTestAuthChanged();
  /**
   * CUT-A — invalidateAppBootAll leaves status=idle and aborts in-flight boot.
   * Re-arm ensureAppBoot so delivery feed gate can reach ready|anonymous.
   */
  void import("@/lib/app-boot/run-app-boot").then(({ ensureAppBoot }) => {
    void ensureAppBoot();
  });
}

/** performClientLogout 직후 SIGNED_OUT 이벤트 중복 full wipe 방지 */
export function markExplicitLogoutWipeDone(): void {
  explicitLogoutWipeAt = Date.now();
}

export function shouldSkipSignedOutEventWipe(): boolean {
  return Date.now() - explicitLogoutWipeAt < EXPLICIT_LOGOUT_WIPE_SKIP_MS;
}

/**
 * fresh login 직후 — guest/anonymous boot 만 auth-upgrade invalidation.
 * CONTRACT: logout wipe(`invalidateAppBootAll`) 금지. prime 가 세션 프로필을 심고
 * ensureAppBoot 가 authenticated lite 로 이어서 맞춘다.
 */
export function invalidateGuestCachesForFreshLogin(): void {
  if (typeof window === "undefined") return;
  clearGuestAuthState();
  invalidateAppBootForAuthUpgrade();
  invalidateClientMembershipResolveFlight();
  /** CUT-B1 — drop guest hub_summary 401 negative cache so login can refetch. */
  // P0-B: 배달 개인정보성 캐시 전부(허브 요약·주문 상세·이벤트·ETA) 폐기 + 진행 중 응답 무효화
  wipeDeliveryPrivateClientCaches();
  resetSignupGateSessionFlags();
  /** 비로그인 때 받은 가입 재료 응답(`authenticated:false`)·사본을 로그인 뒤 다시 쓰지 않게 (전체 감사 A7) */
  invalidateMandatoryAddressGateClientCache();
  invalidateRegistrationPending();
  markTradeMarketplaceMemberBrowseReseed();
  dispatchTestAuthChanged();
}

async function runWipeClientSessionState(
  reason: ClientSessionWipeReason,
  setPostLogoutGuard: boolean
): Promise<void> {
  /**
   * Caller order: supabase.auth.signOut (SSR cookie clear via document.cookie)
   * → wipe. Flush after that clear so CookieManager disk drops auth cookies.
   * No fixed delay; browser clear is sync into CookieManager memory before wipe.
   */
  if (reason === "user_logout" || reason === "account_switched") {
    await flushAndroidAuthCookies("logout_wipe");
  }
  if (reason === "user_logout" || reason === "account_switched") {
    await revokeNativeKakaoSessionIfAvailable();
    await revokeNativeGoogleSessionIfAvailable();
  }
  if (reason === "account_switched") {
    await disconnectNativeDevicesOnAccountSwitch().catch(() => undefined);
  }
  /**
   * Native Badge clear is NOT owned here.
   * Durable await gate: `runExplicitLogoutFlow` (and corrupt-session force clear).
   * Defensive post-reload: NativeBadgeSync clear_logout on terminal_guest.
   */
  const previousUserId = getBoundAuthUserId();
  await teardownCommunityMessengerCallOnAuthExit(
    reason === "account_switched" ? "account_switch" : "logout"
  );
  await disconnectSupabaseRealtime();
  resetInMemoryClientStores();
  await clearAllLocalRoomSnapshots();
  /** 거래 글쓰기 기기 보관 사진 — 로컬 초안과 함께 비운다 (기다리지 않음 · 실패 무시) */
  void deleteTradeWriteDraftPhotoDatabase();
  resetAuthClientCaches(previousUserId);
  resetSignupGateSessionFlags();
  /** F3-a 지난 실행 값 사진 — 이전 계정 값이 다음 첫 그림에 보이지 않게 (아래 일괄 삭제와 별도로 명시) */
  clearLastRunSnapshot();
  clearEphemeralLocalStorage();
  clearBoundAuthUserId();
  /**
   * sessionStorage.clear() runs above. Durable marketplace guest-all marker MUST be written
   * after that clear and before hard navigateAfterAuthExit — otherwise history Back to
   * /market?location=city… loses logout reseed intent (ISSUE #1).
   */
  clearEphemeralSessionStorage({ setPostLogoutGuard });
  if (reason === "user_logout" || reason === "account_switched") {
    markTradeMarketplaceGuestAllAfterAuthExit();
    void import("@/lib/push/native/push-route-native-bridge").then(({ clearNativePersistedPendingPushRoute }) => {
      void clearNativePersistedPendingPushRoute({ force: true });
    });
  }
  closeAllServiceWorkerNotifications();
  if (shouldClearBrowserCacheStorage(reason)) {
    void clearBrowserCacheStorageBestEffort();
  }
  dispatchTestAuthChanged();
}

async function disconnectSupabaseRealtime(): Promise<void> {
  const sb = getSupabaseClient();
  if (!sb) return;
  try {
    await sb.removeAllChannels();
  } catch {
    /* ignore */
  }
}

/**
 * @param options.setPostLogoutGuard — 로그아웃·SIGNED_OUT 시 bfcache 뒤로가기 reload 가드
 */
export async function wipeClientSessionState(
  reason: ClientSessionWipeReason,
  options?: { setPostLogoutGuard?: boolean }
): Promise<void> {
  if (typeof window === "undefined") return;

  const setPostLogoutGuard =
    options?.setPostLogoutGuard ??
    (reason === "user_logout" || reason === "account_switched");

  return runSingleFlight(WIPE_SINGLE_FLIGHT_KEY, () =>
    runWipeClientSessionState(reason, setPostLogoutGuard)
  );
}

/** 로그인 bootstrap 완료 후 bfcache 가드 해제 */
export function clearPostLogoutBfcacheGuard(): void {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.removeItem(POST_LOGOUT_BFCACHE_GUARD_KEY);
  } catch {
    /* ignore */
  }
  resetAuthExitNavigateGuard();
}
