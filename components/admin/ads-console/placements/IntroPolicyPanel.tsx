"use client";

/**
 * 자리·순서 › 앱 인트로 — 인트로 전체 설정(「인트로 켜기」 · 「휴대폰이 앱을 종료한 뒤 다시 켤 때도」).
 * 광고 설계 v4 7-19 로 `/admin/platform-promotion/intro` 의 목록 탭이 광고 콘솔로 넘어가면서(고급 탭만 남음) 이 설정을
 * 열 곳이 없어졌다 — 같은 읽기 API(`GET /api/admin/launch-intro/pool`)와 같은 저장 API(`PUT …/pool/policy`, 읽은 판 기준 409)를
 * 그대로 쓰는 설정 칸을 이 자리에 둔다. 저장 409 면 멈추고 새 값을 다시 읽는다(덮어쓰지 않음).
 * 계산(요청 본문·다음 값)은 `intro-policy-model.ts`.
 */
import { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminSwitch } from "@/components/admin/ui/AdminSwitch";
import { AdminErrorState, AdminLoadingState, AdminResultBanner } from "@/components/admin/ui/AdminStateViews";
import { useAdminRouteAction } from "@/components/admin/access/use-admin-route-access";
import {
  LAUNCH_INTRO_POOL_API,
  launchIntroPoolErrorText,
  launchIntroPoolRequest,
} from "@/components/admin/launch-intro/launch-intro-pool-client";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { normalizeLaunchIntroPoolPolicy, type LaunchIntroPoolPolicy } from "@/lib/launch-intro/pool";
import {
  INTRO_POLICY_ACCESS_PATH,
  INTRO_POLICY_FIELDS,
  INTRO_POLICY_PUT_URL,
  introPolicyPutBody,
} from "@/components/admin/ads-console/placements/intro-policy-model";

type Result = { ok: true; message: string } | { ok: false; code: string; message?: string } | null;

export function IntroPolicyPanel() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const access = useAdminRouteAction(INTRO_POLICY_ACCESS_PATH);
  const canWrite = !access.loading && access.allowed;
  const [policy, setPolicy] = useState<LaunchIntroPoolPolicy | null>(null);
  const [revision, setRevision] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<{ code: string; httpStatus?: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(LAUNCH_INTRO_POOL_API, { credentials: "same-origin", cache: "no-store" });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; policy?: unknown; policyRevision?: string | null };
      if (!res.ok || !json.ok) {
        setLoadError({ code: json.error ?? "load_failed", httpStatus: res.status });
        return;
      }
      setLoadError(null);
      setPolicy(normalizeLaunchIntroPoolPolicy(json.policy));
      setRevision(json.policyRevision ?? null);
    } catch {
      setLoadError({ code: "network" });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (field: keyof LaunchIntroPoolPolicy, next: boolean, label: string) => {
    if (!policy || !canWrite) return;
    const confirmed = await confirmAdminAction({
      ko,
      action: "save",
      title: t("admin_launch_intro_v3_policy_confirm_title"),
      description: next
        ? t("admin_launch_intro_v3_policy_turn_on_desc", { label })
        : t("admin_launch_intro_v3_policy_turn_off_desc", { label }),
      confirmLabel: next ? t("admin_launch_intro_v3_turn_on") : t("admin_launch_intro_v3_turn_off"),
    });
    if (!confirmed.ok) return;
    setBusy(true);
    setResult(null);
    const res = await launchIntroPoolRequest(INTRO_POLICY_PUT_URL, "PUT", introPolicyPutBody(policy, field, next, revision));
    setBusy(false);
    if (!res.ok) {
      setResult({ ok: false, code: res.error, message: launchIntroPoolErrorText(res.error, t) });
      if (res.status === 409) await load();
      return;
    }
    setResult({ ok: true, message: t("admin_launch_intro_v3_switched") });
    await load();
  };

  return (
    <div className="space-y-2 rounded-ui-rect border border-sam-border bg-sam-surface p-4" data-ads-placements-intro-policy="">
      <p className="text-[14px] font-semibold text-sam-fg">{t("ads_v4_c_intro_policy_title")}</p>
      <AdminResultBanner ko={ko} result={result} onClose={() => setResult(null)} />
      {loadError ? (
        <AdminErrorState ko={ko} code={loadError.code} httpStatus={loadError.httpStatus} onRetry={() => void load()} />
      ) : !policy ? (
        <AdminLoadingState ko={ko} />
      ) : (
        <div className="flex flex-wrap items-center gap-4">
          {INTRO_POLICY_FIELDS.map((f) => (
            <span key={f.field} className="inline-flex items-center gap-2 text-[14px] text-sam-fg" data-ads-placements-intro-policy-field={f.field}>
              <AdminSwitch
                checked={policy[f.field]}
                disabled={!canWrite || busy}
                label={t(f.labelKey)}
                onChange={(v) => void save(f.field, v, t(f.labelKey))}
              />
              {t(f.labelKey)}
            </span>
          ))}
        </div>
      )}
      {!access.loading && !access.allowed ? <p className="text-[12px] text-sam-muted">{t("ads_v4_c_intro_policy_no_write")}</p> : null}
      <p className="text-[12px] text-sam-muted">{t("ads_v4_c_intro_policy_note")}</p>
    </div>
  );
}
