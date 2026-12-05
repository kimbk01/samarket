"use client";

import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AppBackButton } from "@/components/navigation/AppBackButton";
import { MobileConfirmBottomSheet } from "@/components/ui/MobileConfirmBottomSheet";
import { MyStateView } from "@/components/mypage/ds/MyStateView";
import { runHistoryBackWithFallback } from "@/lib/navigation/history-back-fallback";
import { useOverlayHardwareBack } from "@/lib/ui/overlay-back-stack";
import { useUnsavedTraverseGuard } from "@/lib/navigation/use-unsaved-traverse-guard";
import { peekMemberAddressCallerContext } from "@/lib/addresses/member-address-caller-context";
import { invalidateMypageSummary } from "@/lib/mypage/mypage-home-summary-client";
import { useRouter, useSearchParams } from "next/navigation";
import { AddressPlatformDetailClient } from "@/components/addresses/AddressPlatformDetailClient";
import { MySubpageHeader } from "@/components/my/MySubpageHeader";
import { consumeMapAddressPick, consumeMapAddressPickContext } from "@/lib/map/map-address-pick-storage";
import {
  describeMeAddressesListFailure,
  fetchMeAddressesListSingleFlight,
  shouldShowMeAddressesListMigrationHint,
} from "@/lib/addresses/address-list-client-cache";
import { meAddressesListFailureDetail } from "@/lib/addresses/user-address-api-error-i18n";
import { commitUserAddressListAfterMutation } from "@/lib/addresses/user-addresses-sync";
import type { UserAddressDTO } from "@/lib/addresses/user-address-types";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { MessageKey } from "@/lib/i18n/messages";
import {
  buildMypageAddressEditHref,
  buildMypageAddressMapHref,
  buildMypageAddressSearchHref,
  buildMypageAddressesHref,
  parseAddressFlowPurpose,
  parseSafeInternalReturnTo,
} from "@/lib/addresses/mypage-addresses-return-to";
import {
  clearAddressEditDraftV3,
  clearAddressPlatformV2Draft,
  clearMypageAddressSearchQuery,
  readAddressPlatformV2Draft,
  shouldRedirectCreateDetailToSearch,
  writeAddressPlatformV2Draft,
} from "@/lib/addresses/canonical-address-draft-storage";
import {
  draftFromSavedRow,
  resolveCanonicalAddressFromLatLng,
  resolveCanonicalAddressFromPlaceId,
} from "@/lib/addresses/canonical-address-resolver";
import { isKoreaLatLng } from "@/lib/addresses/kr/kr-sigungu";
import type { CanonicalAddressDraft } from "@/lib/addresses/canonical-address-draft";
import { clearAddressFlowExitHref, writeAddressFlowExitHref } from "@/lib/addresses/mypage-address-flow-exit";
import { isRegistrationStepPath } from "@/lib/auth/dibay-registration-steps";
import {
  MYPAGE_ADDRESS_MANAGE_PAGE_ROOT_CLASS,
} from "@/lib/addresses/mypage-address-manage-layout";
import { MYPAGE_BODY_COLUMN_CLASS } from "@/lib/ui/mypage-responsive-breakpoints";
import { useRegionViewerUserId } from "@/hooks/useRegionViewerUserId";
import { usePinChromeToVisualViewportTop } from "@/lib/ui/use-pin-chrome-to-visual-viewport-top";

function AddressEditorPageChrome(props: {
  titleKey: MessageKey;
  backHref: string;
  children: ReactNode;
  /** 지정 시 헤더 뒤로가 이 함수를 거친다(미저장 확인, S07) */
  onBack?: () => void;
}) {
  const { titleKey, backHref, children, onBack } = props;
  const chromeRef = useRef<HTMLDivElement | null>(null);
  /** iOS 키보드가 화면을 밀어도 뒤로가기 헤더는 보이는 영역 상단에 고정 */
  usePinChromeToVisualViewportTop(chromeRef);
  return (
    <div className={MYPAGE_ADDRESS_MANAGE_PAGE_ROOT_CLASS} data-form-keyboard-surface="1" data-keyboard-tap-dismiss="1">
      <div ref={chromeRef} className="relative z-10 shrink-0" data-form-keyboard-sticky-chrome="1">
        <MySubpageHeader
          inlineChrome
          registerMainTier1={false}
          titleKey={titleKey}
          backHref={backHref}
          leftSlot={
            onBack ? <AppBackButton preferHistoryBack={false} onBack={onBack} ariaLabelKey="nav_back" /> : undefined
          }
          hideCtaStrip
          showHubQuickActions
        />
      </div>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">{children}</div>
    </div>
  );
}

function AddressEditorPageInner() {
  const { t } = useI18n();
  const router = useRouter();
  const sp = useSearchParams();
  const idFromUrl = (sp.get("id") ?? "").trim();
  const mapBootstrapUrl = sp.get("map") === "1";
  const returnTo = parseSafeInternalReturnTo(sp.get("returnTo"));
  /** 주소 입력 시안: 배달 진입 = 배달 정보(6번), 그 밖 = 주소 저장(4번) */
  const purpose = parseAddressFlowPurpose(sp.get("purpose"));
  const addressesListHref = buildMypageAddressesHref(returnTo, { purpose });
  const headerTitleKey: MessageKey =
    purpose === "delivery" ? "addr_v3_delivery_info_title" : idFromUrl ? "addr_ui_edit_title" : "addr_v3_save_title";

  const [list, setList] = useState<UserAddressDTO[]>([]);
  /** 주소 목록을 받아 왔는지 — 받기 전 대표 토글 판정 금지 (A4) */
  const [listReady, setListReady] = useState(false);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [loadErrMigrationHint, setLoadErrMigrationHint] = useState(false);
  const [bootstrapping, setBootstrapping] = useState(true);
  const [mode, setMode] = useState<"create" | "edit">("create");
  const [editTarget, setEditTarget] = useState<UserAddressDTO | null>(null);
  const [platformDraft, setPlatformDraft] = useState<CanonicalAddressDraft | null>(null);
  const viewerUserId = useRegionViewerUserId();
  const draftUserId = viewerUserId && viewerUserId !== "guest" ? viewerUserId : "";

  const mapHandledRef = useRef(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false);
  /** 대표 지정 목적으로 들어온 경우(`set_default_master`) — 추가 시 대표 토글 기본 ON (S07 확인 필요 항목) */
  const [callerPrefersMaster] = useState(
    () => peekMemberAddressCallerContext()?.apply.kind === "set_default_master",
  );

  const leaveNow = useCallback(() => {
    runHistoryBackWithFallback(router, addressesListHref);
  }, [addressesListHref, router]);

  const requestLeave = useCallback(() => {
    if (dirty) {
      setLeaveConfirmOpen(true);
      return;
    }
    leaveNow();
  }, [dirty, leaveNow]);

  /** Android 뒤로 — 변경 있으면 미저장 확인 */
  useOverlayHardwareBack(dirty && !leaveConfirmOpen, () => setLeaveConfirmOpen(true));
  /** 브라우저·기록 뒤로 — 기록 추가 없이 이동만 취소하고 확인 (BK-05) */
  const traverseGuard = useUnsavedTraverseGuard(dirty, () => setLeaveConfirmOpen(true));

  useEffect(() => {
    let cancelled = false;
    /** 화면을 떠나거나 다시 읽으면 진행 중인 핀 해석을 끊는다 (설계 §7 · G2) */
    const pinAbort = new AbortController();
    const incomingHandoff = !idFromUrl && !mapBootstrapUrl ? readAddressPlatformV2Draft() : null;
    const incomingDraft = incomingHandoff && !incomingHandoff.addressId ? incomingHandoff.draft : null;
    if (incomingDraft) {
      setPlatformDraft(incomingDraft);
      setMode("create");
      setEditTarget(null);
      setBootstrapping(false);
    }

    void (async () => {
      setLoadErr(null);
      setLoadErrMigrationHint(false);
      const result = await fetchMeAddressesListSingleFlight();
      if (cancelled) return;
      if (!result.ok) {
        setList([]);
        if (!incomingDraft) {
          setLoadErr(describeMeAddressesListFailure(result, t));
          setLoadErrMigrationHint(shouldShowMeAddressesListMigrationHint(result));
        }
        setBootstrapping(false);
        return;
      }
      const rows = result.rows;
      setList(rows);
      setListReady(true);

      let replaceId = idFromUrl;

      if (mapBootstrapUrl && !mapHandledRef.current) {
        mapHandledRef.current = true;
        const pick = consumeMapAddressPick();
        const ctx = consumeMapAddressPickContext();
        if (pick) {
          /**
           * 지도에서 이미 장소(장소 id)까지 정해 온 경우 — 핀 전체 해석(역지오·근처·상세 3)을 다시 하지 않고
           * 그 장소 상세 1번(기억에 있으면 0번)으로 초안을 만든다. 좌표는 지도에서 고른 핀 그대로 (설계 §7 · G3).
           * 장소 id 가 없거나 상세를 못 받으면 핀 해석.
           */
          const pin = { lat: pick.latitude, lng: pick.longitude };
          const fromPlace =
            pick.placeId && !isKoreaLatLng(pin.lat, pin.lng)
              ? await resolveCanonicalAddressFromPlaceId(pick.placeId, pin).catch(() => null)
              : null;
          if (cancelled) return;
          const fromPick =
            fromPlace ??
            (await resolveCanonicalAddressFromLatLng(pick.latitude, pick.longitude, null, {
              signal: pinAbort.signal,
            }));
          if (cancelled) return;
          setPlatformDraft(fromPick);
          if (ctx.source === "edit") {
            const row = rows.find((a) => a.id === ctx.addressId);
            setEditTarget(row ?? null);
            setMode(row ? "edit" : "create");
            if (row) replaceId = row.id;
          } else {
            setMode("create");
            setEditTarget(null);
            replaceId = "";
          }
        }
        const nextPath = buildMypageAddressEditHref({
          returnTo,
          id: replaceId || undefined,
        });
        router.replace(nextPath);
      } else if (!mapBootstrapUrl) {
        if (idFromUrl) {
          const row = rows.find((a) => a.id === idFromUrl);
          setEditTarget(row ?? null);
          setMode(row ? "edit" : "create");
          /** 좌표 없는 저장 행 — 재검색(UX-002)으로 받은 handoff draft 사용 */
          if (row) {
            /** 이 주소의 지도 확인(위치 변경)·재검색 결과가 있으면 그것이 우선 — 없으면 저장된 위치 */
            const handoff = readAddressPlatformV2Draft();
            setPlatformDraft(
              handoff?.addressId === row.id ? handoff.draft : draftFromSavedRow(row),
            );
          }
        } else {
          setMode("create");
          setEditTarget(null);
          const handoff = readAddressPlatformV2Draft();
          const draft = incomingDraft ?? (handoff && !handoff.addressId ? handoff.draft : null);
          if (draft) {
            setPlatformDraft(draft);
          } else if (shouldRedirectCreateDetailToSearch(idFromUrl, mapBootstrapUrl, draft)) {
            router.replace(buildMypageAddressSearchHref({ returnTo }));
            return;
          }
        }
      }

      setBootstrapping(false);
    })();

    return () => {
      cancelled = true;
      pinAbort.abort();
    };
  }, [idFromUrl, mapBootstrapUrl, returnTo, router, t, reloadKey]);

  if (bootstrapping) {
    return (
      <AddressEditorPageChrome titleKey={headerTitleKey} backHref={addressesListHref}>
        <AddressEditorSkeleton />
      </AddressEditorPageChrome>
    );
  }

  if (loadErr) {
    return (
      <AddressEditorPageChrome titleKey={headerTitleKey} backHref={addressesListHref}>
        <div className={`${MYPAGE_BODY_COLUMN_CLASS} flex flex-col`}>
          <MyStateView
            kind="error"
            template="form"
            error={{
              message: loadErr,
              detail: meAddressesListFailureDetail(loadErr, t),
              onRetry: () => {
                setBootstrapping(true);
                setReloadKey((k) => k + 1);
              },
            }}
          />
          {loadErrMigrationHint ? (
            <p className="-mt-6 text-center sam-text-helper text-sam-muted">{t("addr_ui_migration_hint")}</p>
          ) : null}
        </div>
      </AddressEditorPageChrome>
    );
  }

  return (
    <AddressEditorPageChrome titleKey={headerTitleKey} backHref={addressesListHref} onBack={requestLeave}>
      <AddressPlatformDetailClient
        draftUserId={draftUserId}
        researchHref={buildMypageAddressSearchHref({ returnTo, id: mode === "edit" ? editTarget?.id : null, purpose })}
        purpose={purpose}
        listReady={listReady}
        onChangeLocation={(current) => {
          const id = mode === "edit" ? editTarget?.id ?? null : null;
          writeAddressPlatformV2Draft({ draft: current, source: "pin", addressId: id });
          router.replace(buildMypageAddressMapHref({ returnTo, id: id ?? undefined, purpose }));
        }}
        mode={mode}
        initial={editTarget}
        draft={platformDraft}
        allAddresses={list}
        callerPrefersMaster={callerPrefersMaster}
        onDirtyChange={setDirty}
        onSaved={async () => {
          try {
            clearAddressPlatformV2Draft();
            clearAddressEditDraftV3(draftUserId, mode === "edit" ? editTarget?.id : null);
            /** 저장 성공 — 다음 주소 추가 시 이전 검색어가 남지 않게 (UX-001) */
            clearMypageAddressSearchQuery();
            await commitUserAddressListAfterMutation();
            invalidateMypageSummary();
          } finally {
            /**
             * 가입 단계(대표 주소)로 돌아갈 때는 주소 흐름 기록을 남기지 않는다 — 가입 단계 화면이 서버 판정으로 다음 화면을 정하고,
             * 남은 기록 때문에 가입을 마친 뒤 내정보 › 주소의 뒤로·주소 고르기가 가입 단계 주소로 가던 결함(2026-11-27 재감사 A1).
             */
            if (returnTo && isRegistrationStepPath(returnTo)) clearAddressFlowExitHref();
            else if (returnTo) writeAddressFlowExitHref(returnTo);
            router.replace(returnTo || addressesListHref);
          }
        }}
      />
      <MobileConfirmBottomSheet
        open={leaveConfirmOpen}
        title={t("popup_unsaved_leave_title")}
        cancelLabel={t("popup_keep_editing")}
        confirmLabel={t("popup_cta_leave")}
        confirmTone="danger"
        onCancel={() => setLeaveConfirmOpen(false)}
        onConfirm={() => {
          setLeaveConfirmOpen(false);
          setDirty(false);
          clearAddressPlatformV2Draft();
          clearAddressEditDraftV3(draftUserId, mode === "edit" ? editTarget?.id : null);
          traverseGuard.release();
          leaveNow();
        }}
      />
    </AddressEditorPageChrome>
  );
}

/** 진입 부트스트랩 — 지도 240 회색 + 입력 3줄 (S07 구조 일치 스켈레톤) */
function AddressEditorSkeleton() {
  return (
    <div className={`${MYPAGE_BODY_COLUMN_CLASS} space-y-3 py-3`} aria-busy="true" data-testid="address-editor-skeleton">
      <div className="h-[240px] rounded-ui-rect bg-sam-border-soft/70 motion-safe:animate-pulse md:h-[280px]" />
      <MyStateView kind="loading" template="form" rows={3} />
    </div>
  );
}

function AddressEditorPageFallback() {
  const addressesListHref = buildMypageAddressesHref(null);
  return (
    <AddressEditorPageChrome titleKey="addr_ui_add_title" backHref={addressesListHref}>
      <AddressEditorSkeleton />
    </AddressEditorPageChrome>
  );
}

export function AddressEditorPageClient() {
  return (
    <Suspense fallback={<AddressEditorPageFallback />}>
      <AddressEditorPageInner />
    </Suspense>
  );
}
