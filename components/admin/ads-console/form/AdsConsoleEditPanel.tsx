"use client";

/**
 * 광고 상세 수정 모드 (설계 plan-v4 §6-3) — 상세 주소 `?edit=1`. 등록과 같은 폼(`AdsForm`)을 같은 화면에서 연다.
 * 저장(주 버튼) → 확인창에 바뀐 칸 「전 → 후」 → `/api/admin/ads-console/update` (종류마다 기존 수정 경로).
 * 다른 사람이 먼저 저장했으면(409) 덮어쓰지 않고 새 값을 다시 읽는다.
 * 회원·매장이 돈 낸 광고는 설계 표 칸만 (회원 피드 배너 = 그림·연결·기간 · 상위노출 = 기간).
 */
import {
  ADS_CONSOLE_OUT_OF_SCOPE_ERROR,
  ADS_CONSOLE_OUT_OF_SCOPE_MESSAGE_KEY,
  isAdsConsoleOutOfScopeError,
  withAdsConsoleActionScope,
} from "@/lib/admin/ads-console/action-scope";
import type { AdsConsoleLockedDomain } from "@/lib/admin/ads-console/domain-lock";
import { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { MessageKey } from "@/lib/i18n/messages";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminGuardedButton } from "@/components/admin/ui/AdminGuardedButton";
import { AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adsConsoleWriteGuardPath, useAdsConsoleWriteGuard } from "@/components/admin/ads-console/use-ads-console-write-guard";
import type { AdsConsoleAdvertiserClass, AdsConsoleKind } from "@/lib/admin/ads-console/types";
import {
  adsFormDefaultSpotKey,
  adsFormDiff,
  isAdsFormCreateKind,
  adsFormProblems,
  type AdsFormChange,
  type AdsFormField,
  type AdsFormKind,
  type AdsFormProblem,
  type AdsFormSpotPreset,
  type AdsFormValues,
} from "@/lib/admin/ads-console/new-kinds";
import { isPlacementSpotKey, placementSpot, placementSpotsOfKind } from "@/lib/admin/ads-console/placements/placement-registry";
import { AdsForm } from "./AdsForm";
import { ADS_FORM_FIELD_LABEL } from "./ads-form-ui";
import { useAdminToast } from "@/components/admin/ui/AdminToastHost";
import { adminOperatorErrorMessage } from "@/lib/admin/operator-ux/operator-labels";

type Loaded = {
  formKind: AdsFormKind;
  preset: AdsFormSpotPreset | null;
  advertiserClass: AdsConsoleAdvertiserClass;
  values: AdsFormValues;
  revision: string;
  fields: AdsFormField[];
  editable: AdsFormField[];
};

/** 확인창 줄 — 「칸: 전 → 후」 (빈 값 = (없음)) */
export function adsEditConfirmLines(changes: readonly AdsFormChange[], label: (f: AdsFormField) => string, empty: string, line: (p: { field: string; before: string; after: string }) => string): string[] {
  return changes.map((c) => line({ field: label(c.field), before: c.before || empty, after: c.after || empty }));
}

/** 돈 낸 광고의 기간 수정은 사유가 필요한 기존 경로(보상 연장·기간 수정) → 확인창 단계도 「연장」 */
export function adsEditConfirmAction(kind: AdsFormKind, changes: readonly AdsFormChange[]): "save" | "extend" {
  return (kind === "feed_member" || kind === "promotion") && changes.some((c) => c.field === "period") ? "extend" : "save";
}

export function AdsConsoleEditPanel({
  kind,
  id,
  title,
  onSaved,
  onCancel,
  scope,
}: {
  kind: AdsConsoleKind;
  id: string;
  title: string;
  onSaved: () => void;
  onCancel: () => void;
  /** 범위판(정보 공유) — 서버가 원장 행 도메인을 다시 확인 (5단계 D1 · 범위 밖 403 out_of_scope) */
  scope?: AdsConsoleLockedDomain;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const lang = ko ? "ko" : "en";
  /** 쓰기 권한 — DIPICK 은 배달 광고 쓰기 권한 · 그 밖은 광고 콘솔 확인 (상세 버튼과 같은 확인) */
  const consoleGuard = useAdsConsoleWriteGuard();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [values, setValues] = useState<AdsFormValues | null>(null);
  const [error, setError] = useState<{ code: string; status?: number } | null>(null);
  const [pending, setPending] = useState(false);
  const [problems, setProblems] = useState<AdsFormProblem[]>([]);
  const toast = useAdminToast();
  const setResult = useCallback(
    (r: { ok: true; message: string } | { ok: false; code: string; message?: string }) => {
      if (r.ok) toast.success(r.message);
      else toast.error(r.message ?? adminOperatorErrorMessage(r.code, ko));
    },
    [toast, ko]
  );

  const load = useCallback(async () => {
    setError(null);
    try {
      const q = new URLSearchParams({ kind, id, lang });
      const res = await fetch(`/api/admin/ads-console/update?${q.toString()}`, { credentials: "include", cache: "no-store" });
      const j = (await res.json().catch(() => ({}))) as Partial<Loaded> & { ok?: boolean; error?: string };
      if (!res.ok || !j.ok || !j.values || !j.formKind) {
        setError({ code: j.error ?? "load_failed", status: res.status });
        return;
      }
      const l = j as Loaded;
      setLoaded(l);
      setValues(l.values);
    } catch {
      setError({ code: "network_error" });
    }
  }, [kind, id, lang]);

  useEffect(() => {
    void load();
  }, [load]);

  if (error) {
    return error.code === "kind_not_editable" ? (
      <p className="rounded-ui-rect border border-sam-border bg-sam-app px-3 py-2 text-[13px] text-sam-fg" data-ads-edit-unavailable="1">
        {t("ads_v4_b_edit_not_available")}
      </p>
    ) : (
      <AdminErrorState ko={ko} code={error.code} httpStatus={error.status} onRetry={() => void load()} />
    );
  }
  if (!loaded || !values) return <AdminLoadingState ko={ko} label={t("ads_v4_b_edit_loading")} />;

  const lockedNote =
    loaded.formKind === "feed_member"
      ? t("ads_v4_b_edit_member_note")
      : loaded.formKind === "promotion"
        ? t("ads_v4_b_edit_promotion_note")
        : loaded.formKind === "delivery_banner" && loaded.advertiserClass === "store"
          ? t("ads_v4_b_edit_store_note")
          : null;
  // 그림 규격 = 이 광고 자리 (DIPICK 은 자리마다 규격이 다르다)
  const spotKey = isAdsFormCreateKind(loaded.formKind)
    ? adsFormDefaultSpotKey(loaded.formKind, {
        feedPlacement: loaded.preset?.feedPlacement ?? null,
        inventoryKey: loaded.preset?.inventoryKey ?? null,
      })
    : null;
  const spotImage =
    (spotKey && isPlacementSpotKey(spotKey) ? placementSpot(spotKey).image : null) ?? placementSpotsOfKind(kind)[0]?.image ?? null;

  const save = async () => {
    if (pending) return;
    if (!consoleGuard.allowed(kind)) return;
    const changes = adsFormDiff(loaded.values, values, loaded.editable);
    if (changes.length === 0) {
      setResult({ ok: false, code: "no_changes", message: t("ads_v4_b_no_changes") });
      return;
    }
    const found = adsFormProblems(
      loaded.formKind,
      values,
      "draft",
      changes.map((c) => c.field),
      loaded.preset
    );
    setProblems(found);
    if (found.length) return;
    const lines = adsEditConfirmLines(
      changes,
      (f) => t(ADS_FORM_FIELD_LABEL[f]),
      t("ads_v4_b_empty_value"),
      (p) => t("ads_v4_b_confirm_change", p)
    );
    const confirmed = await confirmAdminAction({
      ko,
      action: adsEditConfirmAction(loaded.formKind, changes),
      title: t("ads_v4_b_confirm_edit_title", { name: title }),
      description: lines.join("\n"),
      confirmLabel: t("ads_v4_b_btn_save"),
    });
    if (!confirmed.ok) return;
    setPending(true);
    try {
      const res = await fetch("/api/admin/ads-console/update", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          withAdsConsoleActionScope({ mode: "edit", kind, id, values, revision: loaded.revision, reason: confirmed.reason ?? "", lang }, scope)
        ),
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; reasonKey?: string; problems?: AdsFormProblem[] };
      if (res.ok && j.ok) {
        onSaved();
        return;
      }
      if (res.status === 409 && (j.error === "stale_revision" || j.error === "stale_updated_at")) {
        // 다른 사람이 먼저 저장 — 덮어쓰지 않고 새 값으로 다시 읽는다
        setResult({ ok: false, code: j.error, message: t("ads_v4_b_conflict") });
        await load();
        return;
      }
      if (j.problems?.length) setProblems(j.problems);
      // 판정 표가 막은 수정 (상태가 바뀜) = 이유 문구
      setResult(
        isAdsConsoleOutOfScopeError(j)
          ? { ok: false, code: ADS_CONSOLE_OUT_OF_SCOPE_ERROR, message: t(ADS_CONSOLE_OUT_OF_SCOPE_MESSAGE_KEY) }
          : j.reasonKey
            ? { ok: false, code: j.error ?? "action_not_allowed", message: t(j.reasonKey as MessageKey) }
            : { ok: false, code: j.error ?? "save_failed" }
      );
    } catch {
      setResult({ ok: false, code: "network_error" });
    } finally {
      setPending(false);
    }
  };

  return (
    <section className="space-y-3" data-ads-edit-panel={loaded.formKind}>
      <div className="flex flex-wrap items-center gap-2" data-ads-edit-actions="1">
        <AdminGuardedButton
          guardPath={adsConsoleWriteGuardPath(kind)}
          showReason
          variant="primary"
          disabled={pending}
          onClick={() => void save()}
          data-ads-edit-save="1"
        >
          {t("ads_v4_b_btn_save")}
        </AdminGuardedButton>
        <AdminActionButton variant="secondary" disabled={pending} onClick={onCancel} data-ads-edit-cancel="1">
          {t("ads_v4_b_btn_cancel")}
        </AdminActionButton>
      </div>
      {lockedNote ? <p className="text-[13px] text-sam-muted">{lockedNote}</p> : null}
      <AdsForm
        kind={loaded.formKind}
        preset={loaded.preset}
        fields={loaded.fields}
        editable={loaded.editable}
        values={values}
        onChange={setValues}
        disabled={pending}
        spotImage={spotImage}
        problems={problems}
        lockedNote={lockedNote}
      />
    </section>
  );
}
