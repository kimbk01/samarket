"use client";

/**
 * 알림 › 알림음 (알림 1단계 · 감사 2-2~2-4 · 시안 ⑤) — 탭 = 듣는 사람(회원 앱 · 매장 사장님 · 운영 관리자 · 통화), 주소 `?tab=`.
 * 행 = 소리 켜기 · 소리(기기 기본음 / DIBAY 기본음 / 올린 파일) · ▶ · 반복 · 「적용」(앱 안 · Android · iPhone 실제 그대로) · 저장.
 * 저장은 기존 단일 쓰기 경로(`PATCH /api/admin/notification-sound-ssot`) 그대로 — 쓰기 API·레거시 동기화는 2단계에서 다룬다.
 */
import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";
import { pickByLanguage } from "@/lib/i18n/pick-by-language";
import { type ChangeEvent, Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ChevronDown, ChevronUp, Loader2, Upload } from "lucide-react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { NotificationSoundDomain } from "@/lib/notifications/notification-sound-types";
import { displayNotificationSoundAssetLabel } from "@/lib/notifications/notification-sound-display-filename";
import { AdminNotificationSoundPreview } from "@/components/admin/settings/AdminNotificationSoundPreview";
import { SOUND_MAX_BYTES } from "@/lib/notifications/notification-sound-ssot-admin-validation";
import { isRepeatRingEvent } from "@/lib/notifications/notification-sound-ssot-repeat-policy";
import { clampCallRingVolume } from "@/lib/notifications/call-sound-policy";
import { isCallIncomingRingEventKey } from "@/lib/notifications/notification-sound-ssot-admin-validation";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminGuardedButton } from "@/components/admin/ui/AdminGuardedButton";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import { AdminSwitch } from "@/components/admin/ui/AdminSwitch";
import { AdminTabs, adminTabButtonId, adminTabPanelId } from "@/components/admin/ui/AdminTabs";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { adminOperatorErrorMessage } from "@/lib/admin/operator-ux/operator-labels";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import { useAdminWriteGuard } from "@/components/admin/access/use-admin-route-access";
import type { MessageKey } from "@/lib/i18n/messages";
import {
  ADMIN_SOUND_GROUP_ORDER,
  ADMIN_SOUND_TABS,
  adminSoundApplyCell,
  adminSoundCurrentFile,
  adminSoundGroupForEvent,
  adminSoundSelection,
  adminSoundShowsRepeat,
  adminSoundTabForEvent,
  adminSoundVolumeControl,
  ADMIN_CALL_RING_SECONDS,
  parseAdminSoundTab,
  type AdminSoundApplyValue,
  type AdminSoundGroup,
  type AdminSoundSource,
  type AdminSoundTab,
} from "@/lib/admin/notification-sounds/admin-notification-sound-tabs";
import { useAdminToast } from "@/components/admin/ui/AdminToastHost";

type AssetRow = {
  id: string;
  label: string;
  kind: string;
  file_url: string | null;
  file_path: string | null;
  legacy_source: unknown;
  enabled: boolean;
  ios_sound_name?: string | null;
};

type EventRow = {
  event_key: string;
  label_ko: string;
  label_en: string;
  domain: NotificationSoundDomain;
  audience: string;
  direction: string;
  default_asset_id: string;
  enabled: boolean;
  legacy_source: unknown;
};

type MappingRow = {
  event_key: string;
  asset_id: string;
  use_device_default: boolean;
  volume: number;
  repeat_count: number;
  cooldown_seconds?: number;
  enabled: boolean;
};

const ALLOWED_SOUND_MIME = new Set([
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
  "audio/ogg",
  "audio/webm",
]);

const TAB_LABEL_KEYS: Record<AdminSoundTab, MessageKey> = {
  member: "admin_notif_snd_tab_member",
  owner: "admin_notif_snd_tab_owner",
  admin: "admin_notif_snd_tab_admin",
  call: "admin_notif_snd_tab_call",
};

const GROUP_LABEL_KEYS: Record<AdminSoundGroup, MessageKey> = {
  notice: "admin_notif_snd_grp_notice",
  benefit: "admin_notif_snd_grp_benefit",
  support: "admin_notif_snd_grp_support",
  chat: "admin_notif_snd_grp_chat",
  trade: "admin_notif_snd_grp_trade",
  order: "admin_notif_snd_grp_order",
  community: "admin_notif_snd_grp_community",
  system: "admin_notif_snd_grp_system",
  owner_order: "admin_notif_snd_grp_owner_order",
  owner_settlement: "admin_notif_snd_grp_owner_settlement",
  admin_work: "admin_notif_snd_grp_admin_work",
  call_voice: "admin_notif_snd_grp_call_voice",
  call_video: "admin_notif_snd_grp_call_video",
};

const APPLY_VALUE_KEYS: Record<AdminSoundApplyValue, MessageKey> = {
  on: "admin_notif_snd_ap_on",
  silent: "admin_notif_snd_ap_silent",
  silent_no_vibrate: "admin_notif_snd_ap_silent_no_vibrate",
  silent_except_urgent: "admin_notif_snd_ap_silent_except_urgent",
  default: "admin_notif_snd_ap_default",
  device_default: "admin_notif_snd_ap_device_default",
  app_ring: "admin_notif_snd_ap_app_ring",
  device_ring: "admin_notif_snd_ap_device_ring",
  system_ring: "admin_notif_snd_ap_system_ring",
};

const SOURCE_LABEL_KEYS: ReadonlyArray<readonly [AdminSoundSource, MessageKey]> = [
  ["device", "admin_notif_snd_src_device"],
  ["dibay", "admin_notif_snd_src_dibay"],
  ["custom", "admin_notif_snd_src_custom"],
];

const DEFAULT_VOLUME = 0.7;
const TAB_ID_BASE = "admin-notif-sounds";

function defaultMappingFromEvent(ev: EventRow): MappingRow {
  return {
    event_key: ev.event_key,
    asset_id: ev.default_asset_id,
    use_device_default: false,
    volume: DEFAULT_VOLUME,
    repeat_count: 1,
    cooldown_seconds: 0,
    enabled: ev.enabled,
  };
}

function mappingSnapshot(row: MappingRow): string {
  return JSON.stringify({
    asset_id: row.asset_id,
    use_device_default: row.use_device_default,
    volume: row.volume,
    repeat_count: row.repeat_count,
    enabled: row.enabled,
  });
}

function isRowDirty(row: MappingRow | undefined, baseline: MappingRow | undefined): boolean {
  if (!row || !baseline) return false;
  return mappingSnapshot(row) !== mappingSnapshot(baseline);
}

function rowForSave(row: MappingRow): MappingRow {
  const repeatSafe = isRepeatRingEvent(row.event_key) ? row : { ...row, repeat_count: 1 };
  // 4단계: 통화 수신 벨 볼륨 하한 20% — 예전에 더 낮게 저장된 행도 저장 때 하한으로 올린다(서버 검증과 같은 하한).
  if (isCallIncomingRingEventKey(row.event_key)) {
    return { ...repeatSafe, volume: clampCallRingVolume(repeatSafe.volume) ?? repeatSafe.volume };
  }
  return repeatSafe;
}

function resolveSoundSource(mapping: MappingRow, asset: AssetRow | undefined): AdminSoundSource {
  if (mapping.use_device_default === true) return "device";
  if (asset?.kind === "dibay_custom") return "custom";
  return "dibay";
}

function ApplyCell({
  tab,
  enabled,
  source,
  iosSoundName,
}: {
  tab: AdminSoundTab;
  enabled: boolean;
  source: AdminSoundSource;
  iosSoundName?: string | null;
}) {
  const { t } = useI18n();
  const cell = adminSoundApplyCell({ tab, enabled, source, iosSoundName });
  const part = (labelKey: MessageKey, value: AdminSoundApplyValue) => (
    <span className="whitespace-nowrap">
      {t(labelKey)}{" "}
      <span className={value === "on" ? "font-semibold text-sam-success" : "text-sam-warning"}>
        {t(APPLY_VALUE_KEYS[value])}
      </span>
    </span>
  );
  return (
    <span className="flex flex-wrap gap-x-1.5 gap-y-0.5 sam-text-helper text-sam-fg" data-testid="admin-sound-apply">
      {part("admin_notif_snd_ap_app", cell.app)}
      <span aria-hidden className="text-sam-muted">·</span>
      {part("admin_notif_snd_ap_android", cell.android)}
      <span aria-hidden className="text-sam-muted">·</span>
      {part("admin_notif_snd_ap_iphone", cell.iphone)}
    </span>
  );
}

function NotificationSoundRow({
  ev,
  tab,
  mapping,
  baseline,
  assetById,
  language,
  pendingCustom,
  expanded,
  isUploading,
  isSaving,
  onPatch,
  onPickSource,
  onUpload,
  onRestore,
  onToggleExpanded,
  onSave,
}: {
  ev: EventRow;
  tab: AdminSoundTab;
  mapping: MappingRow;
  baseline: MappingRow | undefined;
  assetById: Map<string, AssetRow>;
  language: string;
  pendingCustom: boolean;
  expanded: boolean;
  isUploading: boolean;
  isSaving: boolean;
  onPatch: (partial: Partial<MappingRow>) => void;
  onPickSource: (src: AdminSoundSource) => void;
  onUpload: () => void;
  onRestore: () => void;
  onToggleExpanded: () => void;
  onSave: () => void;
}) {
  const { t } = useI18n();
  const asset = assetById.get(mapping.asset_id);
  const label = pickByLanguage(language, ev.label_ko, ev.label_en);
  const dirty = isRowDirty(mapping, baseline);
  const actual = resolveSoundSource(mapping, asset);
  const { shown, awaitingUpload } = adminSoundSelection(actual, pendingCustom);
  const file = adminSoundCurrentFile({ actual, awaitingUpload });
  const enabled = mapping.enabled !== false;
  const showRepeat = adminSoundShowsRepeat(tab, isRepeatRingEvent(ev.event_key));
  const volumeControl = adminSoundVolumeControl(tab, ev.event_key);
  const volumeMinPct = volumeControl.kind === "slider" ? Math.round(volumeControl.min * 100) : 0;
  const volumePct = Math.max(volumeMinPct, Math.round((mapping.volume ?? DEFAULT_VOLUME) * 100));
  const fileLabel =
    file.kind === "device"
      ? t("admin_notif_snd_src_device")
      : file.kind === "awaiting"
        ? t("admin_notif_snd_upload_waiting")
        : displayNotificationSoundAssetLabel(asset, t("admin_notif_snd_src_dibay"));
  const previewUrl = file.canPreview ? (asset?.file_url ?? asset?.file_path ?? null) : null;
  const canSave = dirty && !awaitingUpload && !isSaving && !isUploading;
  const cellCls = "px-3 py-2.5 align-middle";

  return (
    <Fragment>
      <tr className="border-b border-sam-border-soft" data-testid={`admin-sound-row-${ev.event_key}`}>
        <td className={`${cellCls} min-w-[9rem]`}>
          <span className="sam-text-body font-medium text-sam-fg">{label}</span>
          {dirty ? (
            <span className="ml-1.5 rounded-full bg-sam-warning-soft px-2 py-0.5 sam-text-helper text-sam-warning">
              {t("admin_notif_snd_unsaved")}
            </span>
          ) : null}
        </td>
        <td className={cellCls}>
          <AdminSwitch checked={enabled} onChange={(next) => onPatch({ enabled: next })} label={`${label} — ${t("admin_notif_snd_col_on")}`} />
        </td>
        <td className={`${cellCls} min-w-[16rem]`}>
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label={t("admin_notif_snd_col_sound")}>
            {SOURCE_LABEL_KEYS.map(([src, key]) => (
              <AdminChipButton key={src} selected={shown === src} onClick={() => onPickSource(src)}>
                {t(key)}
              </AdminChipButton>
            ))}
          </div>
          {shown === "custom" ? (
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <AdminGuardedButton guardPath="/admin/notifications" variant="secondary" size="sm" disabled={isUploading || isSaving} onClick={onUpload}>
                {isUploading ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                ) : (
                  <Upload className="h-4 w-4" strokeWidth={2} aria-hidden />
                )}
                {t("admin_notif_snd_upload")}
              </AdminGuardedButton>
              <span className="sam-text-helper text-sam-muted">{t("admin_notif_snd_upload_limit")}</span>
            </div>
          ) : null}
        </td>
        <td className={`${cellCls} max-w-[12rem]`}>
          <span
            className={`block truncate sam-text-body-secondary ${file.kind === "file" ? "text-sam-fg" : "text-sam-muted"}`}
            title={fileLabel}
            data-testid="admin-sound-current-file"
          >
            {fileLabel}
          </span>
        </td>
        <td className={cellCls}>
          <AdminNotificationSoundPreview
            soundUrl={previewUrl}
            volume={mapping.volume ?? DEFAULT_VOLUME}
            disabled={!file.canPreview}
            compact
          />
        </td>
        <td className={cellCls}>
          {showRepeat ? (
            <select
              aria-label={`${label} — ${t("admin_notif_snd_col_repeat")}`}
              className="rounded-ui-rect border border-sam-border bg-sam-surface px-2 py-1 sam-text-body text-sam-fg"
              value={mapping.repeat_count}
              onChange={(e) => onPatch({ repeat_count: Number(e.target.value) })}
            >
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          ) : (
            <span className="text-sam-muted">—</span>
          )}
        </td>
        <td className={`${cellCls} min-w-[13rem]`}>
          <ApplyCell tab={tab} enabled={enabled} source={actual} iosSoundName={asset?.ios_sound_name ?? null} />
        </td>
        <td className={`${cellCls} whitespace-nowrap text-right`}>
          <div className="flex items-center justify-end gap-1.5">
            <AdminActionButton
              variant="secondary"
              size="sm"
              onClick={onToggleExpanded}
              aria-expanded={expanded}
              aria-label={`${label} — ${t("admin_notif_snd_details")}`}
            >
              {t("admin_notif_snd_details")}
              {expanded ? <ChevronUp className="h-4 w-4" aria-hidden /> : <ChevronDown className="h-4 w-4" aria-hidden />}
            </AdminActionButton>
            {/* 행마다 저장 — 한 화면에 여러 행이라 primary 가 아닌 보조 (R7: 화면당 primary 1개). */}
            <AdminGuardedButton guardPath="/admin/notifications" variant="secondary" size="sm" disabled={!canSave} onClick={onSave}>
              {t("admin_notif_snd_save")}
            </AdminGuardedButton>
          </div>
        </td>
      </tr>
      {expanded ? (
        <tr className="border-b border-sam-border-soft bg-sam-app">
          <td colSpan={8} className="px-3 py-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 sam-text-body-secondary text-sam-muted">
              {volumeControl.kind === "slider" ? (
                <>
                  <label className="flex min-w-[14rem] flex-1 items-center gap-2">
                    <span className="shrink-0">{t("admin_notif_snd_volume")}</span>
                    <input
                      type="range"
                      min={volumeMinPct}
                      max={100}
                      step={5}
                      value={volumePct}
                      className="min-w-[6rem] flex-1"
                      onChange={(e) => onPatch({ volume: Number(e.target.value) / 100 })}
                    />
                    <span className="w-10 shrink-0 tabular-nums">{volumePct}%</span>
                  </label>
                  <span className="sam-text-helper" data-testid="admin-sound-volume-hint">
                    {volumeControl.hint === "call_ring"
                      ? t("admin_notif_snd_volume_call_hint")
                      : t("admin_notif_snd_volume_hint")}
                  </span>
                </>
              ) : (
                <span className="sam-text-helper" data-testid="admin-sound-volume-hint">
                  {t("admin_notif_snd_volume_ringback_hint")}
                </span>
              )}
              <AdminActionButton variant="secondary" size="sm" disabled={isSaving} onClick={onRestore}>
                {t("admin_notif_snd_restore")}
              </AdminActionButton>
            </div>
          </td>
        </tr>
      ) : null}
    </Fragment>
  );
}

export function AdminNotificationSoundSsotTable() {
  const { t, safeT, language } = useI18n();
  const ko = language !== "en";
  const searchParams = useSearchParams();
  const tab = parseAdminSoundTab(searchParams.get("tab"));
  const [loadErr, setLoadErr] = useState<{ code: string; httpStatus?: number } | null>(null);
  const [assets, setAssets] = useState<AssetRow[]>([]);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [draft, setDraft] = useState<MappingRow[]>([]);
  const [baseline, setBaseline] = useState<MappingRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [uploadingKey, setUploadingKey] = useState<string | null>(null);
  const [pendingCustom, setPendingCustom] = useState<ReadonlySet<string>>(() => new Set());
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const toast = useAdminToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadTargetRef = useRef<{ eventKey: string; domain: NotificationSoundDomain } | null>(null);
  /** 알림 영역 쓰기 = manage 권한(접근표 · 서버 PATCH·upload 와 같은 키) — 없으면 확인창 전에 이유를 알린다. */
  const writeGuard = useAdminWriteGuard("/admin/notifications");

  const assetById = useMemo(() => new Map(assets.map((a) => [a.id, a])), [assets]);
  const eventsByKey = useMemo(() => new Map(events.map((e) => [e.event_key, e])), [events]);
  const baselineByKey = useMemo(() => new Map(baseline.map((r) => [r.event_key, r])), [baseline]);

  const setPending = useCallback((eventKey: string, on: boolean) => {
    setPendingCustom((prev) => {
      if (prev.has(eventKey) === on) return prev;
      const next = new Set(prev);
      if (on) next.add(eventKey);
      else next.delete(eventKey);
      return next;
    });
  }, []);

  const formatSaveError = useCallback(
    (payload: { error?: string; field?: string }) => {
      const code = payload.error ?? "";
      if (code === "repeat_not_allowed_for_once_event") return t("admin_notif_sound_repeat_once_warning");
      if (payload.field) return safeT("admin_notif_sound_save_failed_field", { vars: { field: payload.field } });
      return code ? adminOperatorErrorMessage(code, ko) : t("admin_notif_snd_save_failed");
    },
    [ko, safeT, t]
  );

  const tabs = useMemo(
    () => ADMIN_SOUND_TABS.map((id) => ({ id, label: t(TAB_LABEL_KEYS[id]) })),
    [t]
  );

  const groups = useMemo(() => {
    const inTab = events.filter((e) => adminSoundTabForEvent(e) === tab);
    return ADMIN_SOUND_GROUP_ORDER[tab]
      .map((g) => ({ group: g, rows: inTab.filter((e) => adminSoundGroupForEvent(e) === g) }))
      .filter((x) => x.rows.length > 0);
  }, [events, tab]);

  const applyPayload = useCallback(
    (payload: { assets?: AssetRow[]; events?: EventRow[]; mappings?: MappingRow[] }) => {
      setAssets(payload.assets ?? []);
      setEvents(payload.events ?? []);
      const m = (payload.mappings ?? []).map((x) => ({ ...x }));
      setDraft(m.map((x) => ({ ...x })));
      setBaseline(m);
    },
    []
  );

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    setLoadErr(null);
    try {
      const res = await fetch("/api/admin/notification-sound-ssot", { credentials: "include" });
      const j = (await res.json()) as {
        ok?: boolean;
        assets?: AssetRow[];
        events?: EventRow[];
        mappings?: MappingRow[];
        error?: string;
      };
      if (!res.ok || !j.ok) {
        setLoadErr({ code: j.error ?? "load_failed", httpStatus: res.status });
        return;
      }
      applyPayload(j);
    } catch {
      setLoadErr({ code: "network_error" });
    } finally {
      setLoading(false);
    }
  }, [applyPayload]);

  useEffect(() => {
    void load();
  }, [load]);

  const patchDraft = useCallback(
    (eventKey: string, partial: Partial<MappingRow>) => {
      if (!isRepeatRingEvent(eventKey) && partial.repeat_count != null && partial.repeat_count > 1) {
        setErr(t("admin_notif_sound_repeat_once_warning"));
        return;
      }
      setDraft((prev) => {
        const idx = prev.findIndex((r) => r.event_key === eventKey);
        if (idx >= 0) {
          return prev.map((r) => (r.event_key === eventKey ? { ...r, ...partial } : r));
        }
        const ev = eventsByKey.get(eventKey);
        if (!ev) return prev;
        return [...prev, { ...defaultMappingFromEvent(ev), ...partial }];
      });
    },
    [eventsByKey, t]
  );

  const pickSource = useCallback(
    (ev: EventRow, src: AdminSoundSource) => {
      if (src === "device") {
        setPending(ev.event_key, false);
        patchDraft(ev.event_key, { use_device_default: true });
        return;
      }
      if (src === "dibay") {
        setPending(ev.event_key, false);
        patchDraft(ev.event_key, { use_device_default: false, asset_id: ev.default_asset_id });
        return;
      }
      // 올린 파일 — 이미 올린 파일이 있으면 그 파일, 없으면 업로드를 기다린다(선택이 DIBAY 기본음으로 튀지 않음).
      setPending(ev.event_key, true);
      patchDraft(ev.event_key, { use_device_default: false });
    },
    [patchDraft, setPending]
  );

  const uploadSoundFile = useCallback(
    async (eventKey: string, domain: NotificationSoundDomain, file: File) => {
      if (!writeGuard.allowed) return;
      if (file.size > SOUND_MAX_BYTES) {
        setErr(t("admin_notif_snd_file_too_large"));
        return;
      }
      const mime = file.type || "application/octet-stream";
      if (!ALLOWED_SOUND_MIME.has(mime)) {
        setErr(t("admin_notif_snd_upload_failed"));
        return;
      }

      setUploadingKey(eventKey);
      setErr(null);
      try {
        const fd = new FormData();
        fd.append("file", file);
        fd.append("label", file.name.slice(0, 255));
        fd.append("domain", domain);
        const res = await fetch("/api/admin/notification-sound-ssot/upload", {
          method: "POST",
          credentials: "include",
          body: fd,
        });
        const j = (await res.json()) as {
          ok?: boolean;
          asset_id?: string;
          file_url?: string | null;
          error?: string;
        };
        if (!res.ok || !j.ok || !j.asset_id) {
          setErr(j.error ? adminOperatorErrorMessage(j.error, ko) : t("admin_notif_snd_upload_failed"));
          return;
        }
        const newAsset: AssetRow = {
          id: j.asset_id,
          label: file.name,
          kind: "dibay_custom",
          file_url: j.file_url ?? null,
          file_path: null,
          legacy_source: { table: "upload", original_filename: file.name },
          enabled: true,
        };
        setAssets((prev) => (prev.some((a) => a.id === newAsset.id) ? prev : [...prev, newAsset]));
        patchDraft(eventKey, { asset_id: j.asset_id, use_device_default: false });
        setPending(eventKey, false);
        toast.success(t("admin_notif_snd_upload_ok"));
      } catch {
        setErr(t("common_network_error_generic"));
      } finally {
        setUploadingKey(null);
      }
    },
    [ko, patchDraft, setPending, t, toast, writeGuard]
  );

  const onFileChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const f = e.target.files?.[0];
      e.target.value = "";
      const target = uploadTargetRef.current;
      if (!f || !target) return;
      void uploadSoundFile(target.eventKey, target.domain, f);
    },
    [uploadSoundFile]
  );

  const openFilePicker = useCallback((eventKey: string, domain: NotificationSoundDomain) => {
    uploadTargetRef.current = { eventKey, domain };
    fileInputRef.current?.click();
  }, []);

  const saveRow = useCallback(
    async (eventKey: string) => {
      if (!writeGuard.allowed) return;
      const row = draft.find((r) => r.event_key === eventKey);
      const base = baselineByKey.get(eventKey);
      if (!row || !isRowDirty(row, base)) return;
      const ev = eventsByKey.get(eventKey);
      const confirmed = await confirmAdminAction({
        level: adminActionLevel("save"),
        ko,
        title: t("admin_notif_snd_save"),
        description: ev ? (ko ? ev.label_ko : ev.label_en) : undefined,
        confirmLabel: t("admin_notif_snd_save"),
      });
      if (!confirmed.ok) return;

      setSavingKey(eventKey);
      setErr(null);
      try {
        const res = await fetch("/api/admin/notification-sound-ssot", {
          method: "PATCH",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mappings: [rowForSave(row)] }),
        });
        const j = (await res.json()) as {
          ok?: boolean;
          assets?: AssetRow[];
          events?: EventRow[];
          mappings?: MappingRow[];
          error?: string;
          field?: string;
        };
        if (!res.ok || !j.ok) {
          setErr(formatSaveError(j));
          return;
        }
        applyPayload(j);
        toast.success(t("admin_notif_snd_saved"));
      } catch {
        setErr(t("common_network_error_generic"));
      } finally {
        setSavingKey(null);
      }
    },
    [applyPayload, baselineByKey, draft, eventsByKey, formatSaveError, ko, t, toast, writeGuard]
  );

  const restoreDefault = useCallback(
    (eventKey: string, defaultAssetId: string) => {
      setPending(eventKey, false);
      patchDraft(eventKey, {
        asset_id: defaultAssetId,
        use_device_default: false,
        enabled: true,
        repeat_count: 1,
        volume: DEFAULT_VOLUME,
      });
    },
    [patchDraft, setPending]
  );

  const thCls = "px-3 py-2 text-left text-[12px] font-bold text-sam-muted";

  return (
    <div className="space-y-4">
      <AdminTabs
        tabs={tabs}
        value={tab}
        ariaLabel={t("admin_notif_snd_tabs_label")}
        defaultValue="member"
        idBase={TAB_ID_BASE}
      />

      <input
        ref={fileInputRef}
        type="file"
        accept="audio/mpeg,audio/mp3,audio/wav,audio/x-wav,audio/ogg,audio/webm"
        className="sr-only"
        onChange={onFileChange}
      />

      {err ? (
        <div role="alert" className="rounded-ui-rect border border-sam-danger bg-sam-danger-soft px-4 py-2 sam-text-body-secondary text-sam-danger">
          {err}
        </div>
      ) : null}

      <div id={adminTabPanelId(TAB_ID_BASE, tab)} role="tabpanel" aria-labelledby={adminTabButtonId(TAB_ID_BASE, tab)} className="space-y-3">
        {tab === "admin" ? (
          <p className="sam-text-body-secondary text-sam-muted" data-testid="admin-sound-admin-shared-hint">
            {t("admin_notif_snd_admin_shared_hint")}
          </p>
        ) : null}
        {tab === "call" ? (
          <div className="space-y-1">
            <p className="sam-text-body-secondary text-sam-muted">{t("admin_notif_snd_call_hint")}</p>
            {/* 4단계: 벨 시간은 고정 — 읽기 전용 표시(입력 없음). */}
            <p className="sam-text-body-secondary font-semibold text-sam-fg" data-testid="admin-sound-call-ring-time">
              {safeT("admin_notif_snd_call_ring_time", { vars: { seconds: String(ADMIN_CALL_RING_SECONDS) } })}
            </p>
          </div>
        ) : null}

        {loading ? (
          <AdminLoadingState ko={ko} label={t("common_loading")} />
        ) : loadErr ? (
          <AdminErrorState ko={ko} code={loadErr.code} httpStatus={loadErr.httpStatus} onRetry={() => void load()} />
        ) : groups.length === 0 ? (
          <AdminEmptyState ko={ko} message={t("admin_notif_snd_empty")} />
        ) : (
          <AdminManagementTableViewport>
            <table className="w-full min-w-[1040px] border-collapse">
              <thead>
                <tr className="border-b border-sam-border">
                  <th className={thCls}>{t("admin_notif_snd_col_name")}</th>
                  <th className={thCls}>{t("admin_notif_snd_col_on")}</th>
                  <th className={thCls}>{t("admin_notif_snd_col_sound")}</th>
                  <th className={thCls}>{t("admin_notif_snd_col_file")}</th>
                  <th className={thCls}>
                    <span className="sr-only">{t("admin_notif_snd_col_preview")}</span>
                  </th>
                  <th className={thCls}>{t("admin_notif_snd_col_repeat")}</th>
                  <th className={thCls}>{t("admin_notif_snd_col_apply")}</th>
                  <th className={thCls}>
                    <span className="sr-only">{t("admin_notif_snd_save")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {groups.map(({ group, rows }) => (
                  <Fragment key={group}>
                    <tr className="border-b border-sam-border-soft bg-sam-app">
                      <td colSpan={8} className="px-3 py-2 sam-text-body-secondary font-semibold text-sam-fg">
                        {t(GROUP_LABEL_KEYS[group])}
                      </td>
                    </tr>
                    {rows.map((ev) => {
                      const m = draft.find((x) => x.event_key === ev.event_key) ?? defaultMappingFromEvent(ev);
                      return (
                        <NotificationSoundRow
                          key={ev.event_key}
                          ev={ev}
                          tab={tab}
                          mapping={m}
                          baseline={baselineByKey.get(ev.event_key)}
                          assetById={assetById}
                          language={language}
                          pendingCustom={pendingCustom.has(ev.event_key)}
                          expanded={expandedKey === ev.event_key}
                          isUploading={uploadingKey === ev.event_key}
                          isSaving={savingKey === ev.event_key}
                          onPatch={(partial) => patchDraft(ev.event_key, partial)}
                          onPickSource={(src) => pickSource(ev, src)}
                          onUpload={() => openFilePicker(ev.event_key, ev.domain)}
                          onRestore={() => restoreDefault(ev.event_key, ev.default_asset_id)}
                          onToggleExpanded={() =>
                            setExpandedKey((cur) => (cur === ev.event_key ? null : ev.event_key))
                          }
                          onSave={() => void saveRow(ev.event_key)}
                        />
                      );
                    })}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </AdminManagementTableViewport>
        )}
      </div>
    </div>
  );
}
