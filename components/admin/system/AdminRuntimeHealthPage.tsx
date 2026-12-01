"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { Sam } from "@/lib/ui/sam-component-classes";
import {
  AdminErrorState,
  AdminLoadingState,
  AdminTechDetails,
} from "@/components/admin/ui/AdminStateViews";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { catalogPair } from "@/lib/i18n/catalog-pair";

type RuntimeHealthPayload = {
  ok?: boolean;
  error?: string;
  hint?: string;
  capabilities?: {
    pg_version?: string | null;
    pg_version_num?: number | null;
    supports_pg_cron?: boolean;
    supports_publication_column_filter?: boolean;
    supports_advanced_rpc?: boolean;
    supports_advisory_lock?: boolean;
    supports_realtime_optimization?: boolean;
    checked_at?: string | null;
  } | null;
  settings?: Record<string, unknown>;
  effective?: Record<string, unknown>;
  warnings?: { code: string; message: string }[];
};

const SETTINGS_KEYS = [
  "enable_pg_cron",
  "enable_realtime_optimization",
  "enable_delivery_realtime_filtering",
  "enable_alert_runner",
  "enable_recovery_runner",
  "enable_auto_actions",
] as const;

const SETTING_LABELS: Record<(typeof SETTINGS_KEYS)[number], { ko: string; en: string; descKo: string; descEn: string }> = {
  enable_pg_cron: { ...catalogPair("admin_scheduled_jobs"), descKo: "DB 예약 작업(주기 스캔 등)을 서버에서 자동 실행합니다.", descEn: "Runs periodic database jobs (scans, etc.) automatically." },
  enable_realtime_optimization: { ...catalogPair("admin_realtime_optimization"), descKo: "실시간 알림 전송량을 줄이는 최적화를 사용합니다.", descEn: "Uses optimizations that reduce realtime traffic." },
  enable_delivery_realtime_filtering: { ...catalogPair("admin_delivery_realtime_filtering"), descKo: "배달 화면에 필요한 변경만 실시간으로 받도록 거릅니다.", descEn: "Filters realtime updates to what delivery screens need." },
  enable_alert_runner: { ...catalogPair("admin_delivery_alert_runner"), descKo: "배달 지연 기준에 따라 배달 경고를 자동으로 만듭니다.", descEn: "Creates delivery alerts automatically from delay rules." },
  enable_recovery_runner: { ...catalogPair("admin_recovery_runner"), descKo: "멈춘 주문·알림을 주기적으로 자동 복구합니다.", descEn: "Periodically recovers stuck orders and alerts." },
  enable_auto_actions: { ...catalogPair("admin_r4d_console_auto_card_title"), descKo: "표시 전용 — 어떤 실행기도 이 값을 읽지 않습니다. 실제 켜기/끄기는 「자동 조치」 화면에서 합니다.", descEn: "Display only — no runner reads this value. Turn auto actions on/off on the Auto actions page." },
};

/** 코드 형태(snake_case)만 오류 코드로 사용 — 원문 메시지는 노출하지 않는다. */
function errCode(status: number, j: { error?: unknown } | null, fallback: string): string {
  const e = j?.error;
  if (typeof e === "string" && /^[a-z][a-z0-9_]*$/i.test(e.trim())) return e.trim();
  if (status === 403) return "forbidden";
  return fallback;
}

function toBool(v: unknown): boolean {
  return v === true;
}

export function AdminRuntimeHealthPage() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [errStatus, setErrStatus] = useState<number | undefined>(undefined);
  const [data, setData] = useState<RuntimeHealthPayload | null>(null);

  const load = useCallback(async (force?: boolean) => {
    setErr(null);
    setErrStatus(undefined);
    try {
      const r = await fetch(`/api/admin/runtime-health${force ? "?force=1" : ""}`, { cache: "no-store" });
      const j = (await r.json().catch(() => null)) as RuntimeHealthPayload | null;
      if (!r.ok || !j?.ok) {
        setErr(errCode(r.status, j, "load_failed"));
        setErrStatus(r.status);
        setData(j);
        return;
      }
      setData(j);
    } catch {
      setErr("network_error");
    }
  }, []);

  useEffect(() => {
    let alive = true;
    void (async () => {
      setLoading(true);
      await load(false);
      if (alive) setLoading(false);
    })();
    return () => {
      alive = false;
    };
  }, [load]);

  const caps = data?.capabilities ?? null;
  const settingsRaw = data?.settings;
  const rows = useMemo(() => {
    const settings = (settingsRaw ?? {}) as Record<string, unknown>;
    return SETTINGS_KEYS.map((k) => ({ key: k, desired: toBool(settings[k]) }));
  }, [settingsRaw]);

  const pgLine = caps?.pg_version
    ? `${caps.pg_version}${caps.pg_version_num ? ` (${caps.pg_version_num})` : ""}`
    : t("admin_system_unknown");
  const yesNo = (v: boolean) => (v ? t("admin_system_supported") : t("admin_system_no"));
  const onOff = (v: boolean) => (v ? t("admin_system_on") : t("admin_system_off"));

  return (
    <div className={`${Sam.page} bg-sam-app min-h-[70vh] px-4 py-8`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-sam-fg">{t("admin_menu_runtime_health")}</h1>
          <p className="mt-1 text-sm text-sam-muted">{t("admin_runtime_health_subtitle")}</p>
        </div>
        <AdminActionButton variant="secondary" disabled={loading} onClick={() => void load(true)}>
          {adminCta("refresh", ko)}
        </AdminActionButton>
      </div>

      <div className={`mt-6 ${Sam.card.base} ${Sam.card.pad}`}>
        <div className="text-sm text-sam-muted">{t("admin_system_database_version")}</div>
        <div className="mt-1 text-sam-fg font-medium">{pgLine}</div>
        {caps?.checked_at ? (
          <div className="mt-2 text-xs text-sam-muted">
            {t("admin_system_checked_at")}: {formatAdminManilaDateTime(caps.checked_at)}
          </div>
        ) : null}
      </div>

      {loading ? (
        <div className="mt-6">
          <AdminLoadingState ko={ko} label={t("common_loading")} />
        </div>
      ) : err ? (
        <div className="mt-6">
          <AdminErrorState ko={ko} code={err} httpStatus={errStatus} onRetry={() => void load(true)} />
          {data?.hint ? <AdminTechDetails ko={ko}>{data.hint}</AdminTechDetails> : null}
        </div>
      ) : null}

      {data?.warnings?.length ? (
        <div className={`mt-6 ${Sam.card.base} ${Sam.card.pad} border border-sam-warning/40`}>
          <div className="font-medium text-sam-warning">{t("admin_runtime_health_warnings_title")}</div>
          <ul className="mt-2 space-y-1 text-sm text-sam-warning">
            {data.warnings.map((w) => (
              <li key={w.code}>{w.message}</li>
            ))}
          </ul>
          <AdminTechDetails ko={ko}>{data.warnings.map((w) => w.code).join(", ")}</AdminTechDetails>
        </div>
      ) : null}

      <div className={`mt-6 ${Sam.card.base} ${Sam.card.pad}`}>
        <div className="font-medium text-sam-fg">{t("admin_system_capabilities")}</div>
        <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm">
          <div>
            <span className="text-sam-muted">{t("admin_system_pg_cron")}</span>{" "}
            <span className="font-medium text-sam-fg">{yesNo(toBool(caps?.supports_pg_cron))}</span>
          </div>
          <div>
            <span className="text-sam-muted">{t("admin_system_publication_column_filter")}</span>{" "}
            <span className="font-medium text-sam-fg">
              {yesNo(toBool(caps?.supports_publication_column_filter))}
            </span>
          </div>
          <div>
            <span className="text-sam-muted">{t("admin_system_advanced_rpc")}</span>{" "}
            <span className="font-medium text-sam-fg">{yesNo(toBool(caps?.supports_advanced_rpc))}</span>
          </div>
          <div>
            <span className="text-sam-muted">{t("admin_system_advisory_lock")}</span>{" "}
            <span className="font-medium text-sam-fg">
              {yesNo(toBool(caps?.supports_advisory_lock))}
            </span>
          </div>
          <div>
            <span className="text-sam-muted">{t("admin_system_realtime_optimization")}</span>{" "}
            <span className="font-medium text-sam-fg">
              {yesNo(toBool(caps?.supports_realtime_optimization))}
            </span>
          </div>
        </div>
      </div>

      <div className={`mt-6 ${Sam.card.base} ${Sam.card.pad}`}>
        <div className="font-medium text-sam-fg">{t("admin_runtime_settings_stored_title")}</div>
        <div className="mt-3 space-y-2">
          {rows.map((r) => (
            <div key={r.key} className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-medium text-sam-fg">
                  {ko ? SETTING_LABELS[r.key].ko : SETTING_LABELS[r.key].en}
                </div>
                <div className="text-xs text-sam-muted">{ko ? SETTING_LABELS[r.key].descKo : SETTING_LABELS[r.key].descEn}</div>
                <div className="text-xs text-sam-muted">
                  {t("admin_system_desired")}: {onOff(r.desired)}
                </div>
                {/* 시스템·플랫폼 운영 감사 v2 (Owner 2026-12-01): 이 값을 읽는 실행기가 없다
                    (platform_runtime_settings 를 읽는 곳 = 이 화면·운영 콘솔 요약뿐). 「실제 적용: 켜짐」·켜기/끄기는 사실이 아니라 뺐다. */}
                <div className="text-xs font-medium text-sam-warning" data-admin-runtime-setting-unread="1">
                  {t("admin_runtime_setting_no_reader")}
                </div>
                <AdminTechDetails ko={ko}>{r.key}</AdminTechDetails>
              </div>
              {r.key === "enable_auto_actions" ? (
                // DEF-42: 자동 조치 ON/OFF 권위 = delivery_auto_actions_runtime_settings (자동 조치 화면).
                // 이 값은 어떤 러너도 읽지 않으므로 여기서는 표시만 하고 권위 화면으로 연결한다.
                <a
                  href="/admin/delivery-auto-actions"
                  className="shrink-0 text-xs font-medium text-signature underline"
                  title={t("admin_r4c_auto_actions_authority_hint")}
                >
                  {t("admin_r4c_auto_actions_authority_link")}
                </a>
              ) : null}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

