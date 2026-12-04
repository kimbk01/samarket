"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { runSingleFlight } from "@/lib/http/run-single-flight";
import { SettingsMemberGate } from "./SettingsMemberGate";
import {
  getUserSettings,
  subscribeUserSettings,
  syncUserSettings,
  updateUserSettings,
} from "@/lib/settings/user-settings-store";
import {
  fetchMeNotificationSettingsGet,
  invalidateMeNotificationSettingsGetFlight,
} from "@/lib/me/fetch-me-notification-settings-client";
import type { MessageKey } from "@/lib/i18n/messages";
import { MyToggle } from "@/components/mypage/ds/MyToggle";
import { MyStateSkeleton } from "@/components/mypage/ds/MyStateView";
import { showMypageToast } from "@/lib/mypage/mypage-toast";
import { saveDualNotificationToggle } from "@/lib/mypage/notification-toggle-dual-save";
import { Sam } from "@/lib/ui/sam-component-classes";
import { MARKETING_CONSENT_DEFAULT, MARKETING_CONSENT_DOC_PATH } from "@/lib/legal/marketing-consent-default";
import { SettingsSection } from "./SettingsSection";
import { WebPushSettingsRow } from "./WebPushSettingsRow";
import { NativePushSettingsRow } from "./NativePushSettingsRow";

/** 도메인 알림 설정(`/api/me/notification-settings`) 토글 키 */
type DomainToggleKey =
  | "sound_enabled"
  | "trade_chat_enabled"
  | "community_chat_enabled"
  | "order_enabled"
  | "store_enabled"
  | "vibration_enabled"
  | "trade_events_enabled"
  | "community_social_enabled"
  | "notice_enabled"
  | "quiet_hours_enabled";

type DomainState = Record<DomainToggleKey, boolean> & {
  quiet_hours_start: string;
  quiet_hours_end: string;
};

const DOMAIN_DEFAULTS: DomainState = {
  sound_enabled: true,
  trade_chat_enabled: true,
  community_chat_enabled: true,
  order_enabled: true,
  store_enabled: true,
  vibration_enabled: true,
  trade_events_enabled: true,
  community_social_enabled: true,
  notice_enabled: true,
  quiet_hours_enabled: false,
  quiet_hours_start: "22:00",
  quiet_hours_end: "08:00",
};

/**
 * PATCH `/api/me/notification-settings` — 성공 여부를 돌려준다(실패 무시 금지, S11).
 * 성공 시 GET 단일 비행 무효화 + `kasama:user-notification-settings-changed` 발행(기존 계약).
 */
/** 혜택·이벤트 동의 저장 — 성공하면 서버가 기록한 시각을 돌려준다. */
async function patchMeMarketingConsent(enabled: boolean): Promise<{ ok: true; at: string | null } | { ok: false }> {
  try {
    const res = await fetch("/api/me/notification-settings", {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ marketing_enabled: enabled }),
    });
    const j = (await res.json().catch(() => ({}))) as { ok?: boolean; marketing_consent?: { at?: string | null } };
    if (!res.ok || !j?.ok) return { ok: false };
    invalidateMeNotificationSettingsGetFlight();
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event("kasama:user-notification-settings-changed"));
    }
    return { ok: true, at: j.marketing_consent?.at ?? null };
  } catch {
    return { ok: false };
  }
}

export async function patchMeNotificationDomain(partial: Record<string, boolean | string | null>): Promise<boolean> {
  try {
    const res = await fetch("/api/me/notification-settings", {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(partial),
    });
    const j = (await res.json().catch(() => ({}))) as { ok?: boolean };
    if (res.ok && j?.ok) {
      invalidateMeNotificationSettingsGetFlight();
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("kasama:user-notification-settings-changed"));
      }
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function ToggleRow({
  label,
  hint,
  children,
  testId,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <div className="border-b border-sam-border-soft px-3 py-2.5 last:border-b-0" data-testid={testId}>
      <div className="flex min-h-[44px] items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <span className="text-[15px] font-semibold text-sam-fg">{label}</span>
          {hint ? <div className="mt-0.5 text-[12px] leading-snug text-sam-muted">{hint}</div> : null}
        </div>
        {children}
      </div>
    </div>
  );
}

/**
 * 알림 설정 (최종 설계 S11) — 전체 푸시 → 채팅 → 거래 → 주문 → 커뮤니티 → 마케팅 → 알림 이메일 → 방해 금지·소리.
 * 모든 토글 = `MyToggle`(낙관 반영 → 실패 시 원래 값 + 토스트). 전체 푸시·마케팅은 두 저장소를 함께 바꾸고
 * 한쪽이라도 실패하면 둘 다 되돌린다.
 */
type MarketingDocView = { title: { ko: string; en: string }; summary: { ko: string; en: string } };

/** PHT 「YYYY-MM-DD HH:mm」 — 마지막 동의·거부 시각 표시 */
function formatConsentTimePht(iso: string | null): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const d = new Date(ms + 8 * 60 * 60 * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} PHT`;
}

export function NotificationsSettingsContent() {
  return <SettingsMemberGate source="settings-notifications">{(userId) => <NotificationsSettingsContentBody userId={userId} />}</SettingsMemberGate>;
}

/** 회원 id 가 정해진 뒤에만 그린다 — 문은 `SettingsMemberGate` */
function NotificationsSettingsContentBody({ userId }: { userId: string }) {
  const { t, language } = useI18n();
  const [settings, setSettings] = useState(() => getUserSettings(userId));

  const [commerceEmailOn, setCommerceEmailOn] = useState(true);
  const [commerceEmailLoaded, setCommerceEmailLoaded] = useState(false);
  const [commerceEmailShowRow, setCommerceEmailShowRow] = useState(false);
  const [commerceEmailColumnMissing, setCommerceEmailColumnMissing] = useState(false);
  const [commerceEmailPatchError, setCommerceEmailPatchError] = useState<string | null>(null);

  const [domain, setDomain] = useState<DomainState>(DOMAIN_DEFAULTS);
  const [domainLoaded, setDomainLoaded] = useState(false);
  const [domainError, setDomainError] = useState(false);
  const [domainReloadKey, setDomainReloadKey] = useState(0);
  /** 혜택·이벤트 수신 동의 (정본 `user_notification_settings.marketing_enabled` · Owner 2026-11-03) */
  const [marketingOn, setMarketingOn] = useState(false);
  const [marketingAt, setMarketingAt] = useState<string | null>(null);
  const [marketingSource, setMarketingSource] = useState<string | null>(null);
  const [marketingDoc, setMarketingDoc] = useState<MarketingDocView>({
    title: { ko: MARKETING_CONSENT_DEFAULT.ko.title, en: MARKETING_CONSENT_DEFAULT.en.title },
    summary: {
      ko: MARKETING_CONSENT_DEFAULT.ko.body.split("\n\n")[0] ?? "",
      en: MARKETING_CONSENT_DEFAULT.en.body.split("\n\n")[0] ?? "",
    },
  });

  const refresh = useCallback(() => setSettings(getUserSettings(userId)), [userId]);
  useEffect(() => {
    refresh();
    void syncUserSettings(userId).then(() => refresh());
    return subscribeUserSettings(({ userId: changedUserId }) => {
      if (changedUserId === userId) refresh();
    });
  }, [refresh, userId]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await runSingleFlight("me:profile:notification-email", () =>
          fetch("/api/me/profile/notification-email", { credentials: "include" })
        );
        if (cancelled) return;
        if (res.status === 401) {
          setCommerceEmailShowRow(false);
        } else {
          const j = await res.clone().json().catch(() => ({}));
          if (!cancelled && j?.ok) {
            setCommerceEmailShowRow(true);
            setCommerceEmailOn(j.notify_commerce_email !== false);
            setCommerceEmailColumnMissing(j.column_missing === true);
            setCommerceEmailPatchError(null);
          } else if (!cancelled) {
            setCommerceEmailShowRow(false);
          }
        }
      } catch {
        /* 행 숨김 — 이메일 알림은 보조 영역(부분 오류는 그 칸만 비움) */
      } finally {
        if (!cancelled) setCommerceEmailLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetchMeNotificationSettingsGet();
        const j = (await res.clone().json().catch(() => ({}))) as {
          ok?: boolean;
          marketing_consent?: { at?: string | null; source?: string | null } | null;
          marketing_doc?: MarketingDocView | null;
          settings?: Partial<Record<DomainToggleKey | "marketing_enabled", boolean>> & {
            quiet_hours_start?: string | null;
            quiet_hours_end?: string | null;
          };
        };
        if (cancelled) return;
        // 실패 시 기본값 토글을 로드된 것처럼 보이지 않게 오류 표시
        if (!res.ok || !j?.ok || !j.settings) {
          setDomainError(true);
          return;
        }
        setDomainError(false);
        const s = j.settings;
        setMarketingOn(s.marketing_enabled === true);
        setMarketingAt(j.marketing_consent?.at ?? null);
        setMarketingSource(j.marketing_consent?.source ?? null);
        if (j.marketing_doc?.title?.ko && j.marketing_doc?.summary) setMarketingDoc(j.marketing_doc);
        setDomain({
          sound_enabled: s.sound_enabled !== false,
          trade_chat_enabled: s.trade_chat_enabled !== false,
          community_chat_enabled: s.community_chat_enabled !== false,
          order_enabled: s.order_enabled !== false,
          store_enabled: s.store_enabled !== false,
          vibration_enabled: s.vibration_enabled !== false,
          trade_events_enabled: s.trade_events_enabled !== false,
          community_social_enabled: s.community_social_enabled !== false,
          notice_enabled: s.notice_enabled !== false,
          quiet_hours_enabled: s.quiet_hours_enabled === true,
          quiet_hours_start:
            typeof s.quiet_hours_start === "string" && s.quiet_hours_start.trim() ? s.quiet_hours_start : "22:00",
          quiet_hours_end:
            typeof s.quiet_hours_end === "string" && s.quiet_hours_end.trim() ? s.quiet_hours_end : "08:00",
        });
      } catch {
        if (!cancelled) setDomainError(true);
      } finally {
        if (!cancelled) setDomainLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, domainReloadKey]);

  const retryDomain = useCallback(() => {
    invalidateMeNotificationSettingsGetFlight();
    setDomainError(false);
    setDomainLoaded(false);
    setDomainReloadKey((k) => k + 1);
  }, []);

  /** 도메인 토글 — 낙관 반영 → PATCH → 실패 시 원래 값 복귀(토스트는 `MyToggle`) */
  const toggleDomain = useCallback(
    async (key: DomainToggleKey, next: boolean): Promise<boolean> => {
      const prev = domain[key];
      setDomain((d) => ({ ...d, [key]: next }));
      // 방해 금지를 켤 때는 화면에 보이는 시각도 함께 저장한다 — 저장된 시각이 없으면 화면은 22:00~08:00 을 보여 주지만
      // 서버는 방해 금지 시간이 없다고 판단해 알림이 그대로 갔다 (2026-11-04 실기 R2 FAIL).
      const ok = await patchMeNotificationDomain(
        key === "quiet_hours_enabled" && next
          ? { [key]: next, quiet_hours_start: domain.quiet_hours_start, quiet_hours_end: domain.quiet_hours_end }
          : { [key]: next },
      );
      if (!ok) setDomain((d) => ({ ...d, [key]: prev }));
      return ok;
    },
    [domain],
  );

  const saveQuietTime = useCallback(
    async (key: "quiet_hours_start" | "quiet_hours_end", value: string) => {
      const prev = domain[key];
      setDomain((d) => ({ ...d, [key]: value }));
      // 시작·끝을 함께 저장 — 한쪽만 저장돼 있으면 서버는 방해 금지 시간이 없다고 판단한다.
      const ok = await patchMeNotificationDomain({
        quiet_hours_start: domain.quiet_hours_start,
        quiet_hours_end: domain.quiet_hours_end,
        [key]: value,
      });
      if (!ok) {
        setDomain((d) => ({ ...d, [key]: prev }));
        showMypageToast(t("mypage_settings_save_failed_reverted"), "error");
      }
    },
    [domain, t],
  );

  const saveUserSetting = useCallback(
    (partial: Parameters<typeof updateUserSettings>[1]) =>
      updateUserSettings(userId, partial),
    [userId],
  );

  const pushOn = settings.push_enabled !== false;

  /** 혜택·이벤트 ON/OFF — 낙관 반영 → PATCH(동의 시각·출처 기록) → 실패 시 원래 값 (토스트는 `MyToggle`) */
  const toggleMarketing = useCallback(
    async (next: boolean): Promise<boolean> => {
      const prev = marketingOn;
      setMarketingOn(next);
      const res = await patchMeMarketingConsent(next);
      if (!res.ok) {
        setMarketingOn(prev);
        return false;
      }
      // 서버가 기록한 시각 그대로 (기기 시계 아님 · 재감사 D-6)
      setMarketingAt(res.at);
      setMarketingSource("settings");
      return true;
    },
    [marketingOn],
  );
  const marketingTitle = language === "en" ? marketingDoc.title.en : marketingDoc.title.ko;
  const marketingSummary = language === "en" ? marketingDoc.summary.en : marketingDoc.summary.ko;

  const domainRows: { key: DomainToggleKey; labelKey: MessageKey; hintKey?: MessageKey }[][] = [
    /* 거래 */
    [
      { key: "trade_chat_enabled", labelKey: "settings_notif_trade_chat", hintKey: "settings_notif_domain_hint" },
      { key: "trade_events_enabled", labelKey: "settings_notif_trade_events" },
    ],
    /* 주문 */
    [
      { key: "order_enabled", labelKey: "settings_notif_order" },
      { key: "store_enabled", labelKey: "settings_notif_store" },
    ],
    /* 커뮤니티 */
    [
      { key: "community_social_enabled", labelKey: "settings_notif_community_social" },
      { key: "notice_enabled", labelKey: "settings_notif_notice" },
    ],
  ];

  const domainSkeletonLabels = [
    t("settings_notif_trade_chat"),
    t("settings_notif_trade_events"),
    t("settings_notif_order"),
    t("settings_notif_store"),
    t("settings_notif_community_social"),
    t("settings_notif_notice"),
  ];

  const renderDomainToggle = (key: DomainToggleKey, label: string) => (
    <MyToggle checked={domain[key]} ariaLabel={label} onChange={(next) => toggleDomain(key, next)} />
  );

  const timeInputClass = `${Sam.input.base} ${Sam.focusRing} !min-h-[40px] w-auto rounded-ui-rect !py-1.5 text-[16px]`;

  return (
    <div className="space-y-2" data-testid="notifications-settings">
      <SettingsSection title={t("common_notifications")} titleClassName="!text-[12px] !font-semibold">
        <ToggleRow label={t("notifications_all")} testId="notif-row-all">
          <MyToggle
            checked={pushOn}
            ariaLabel={t("notifications_all")}
            onChange={(next) =>
              saveDualNotificationToggle({
                next,
                prev: pushOn,
                saveUser: (v) => saveUserSetting({ push_enabled: v }),
                saveDomain: (v) => patchMeNotificationDomain({ service_enabled: v }),
              })
            }
          />
        </ToggleRow>
        <ToggleRow label={t("notifications_chat")}>
          <MyToggle
            checked={settings.chat_push_enabled !== false}
            ariaLabel={t("notifications_chat")}
            onChange={(next) => saveUserSetting({ chat_push_enabled: next })}
          />
        </ToggleRow>
        {/* 감사 7-5 (알림 1단계): 이 칸은 telRING 1:1·그룹 메시지·그룹 초대·친구 요청·수락 알림을 끈다 → 「채팅 알림」 바로 아래.
            저장 칸(community_chat_enabled)·동작은 그대로. 설정을 읽기 전에는 누를 수 없다. */}
        <ToggleRow label={t("settings_notif_community_chat")} testId="notif-row-community_chat_enabled">
          <MyToggle
            checked={domain.community_chat_enabled}
            ariaLabel={t("settings_notif_community_chat")}
            disabled={!domainLoaded || Boolean(domainError)}
            onChange={(next) => toggleDomain("community_chat_enabled", next)}
          />
        </ToggleRow>
        <WebPushSettingsRow pushEnabled={pushOn} />
        <NativePushSettingsRow pushEnabled={pushOn} />
      </SettingsSection>

      {!domainLoaded ? (
        <section className="pt-4" data-testid="notif-domain-skeleton">
          <MyStateSkeleton template="settings" rowLabels={domainSkeletonLabels} />
        </section>
      ) : domainError ? (
        <section className="pt-4">
          <div className="sam-settings-group px-3 py-2.5" role="alert" data-testid="notif-domain-error">
            <p className="text-[12px] leading-snug text-sam-danger">{t("settings_notif_domain_load_failed")}</p>
            <button
              type="button"
              className={`${Sam.btn.secondaryCombo} ${Sam.btn.sm} ${Sam.focusRing} mt-2`}
              onClick={retryDomain}
            >
              {t("common_retry")}
            </button>
          </div>
        </section>
      ) : (
        <>
          {/* 혜택·이벤트 수신 동의 ON/OFF (Owner 2026-11-03) — 이름·설명 = 어드민 약관 관리 marketing 문서 */}
          <SettingsSection title={t("notifications_marketing_group")} titleClassName="!text-[12px] !font-semibold">
            <ToggleRow
              label={marketingTitle}
              testId="notif-row-marketing"
              hint={
                <>
                  <span className="block">{marketingSummary}</span>
                  <span className="mt-1 flex flex-wrap items-center gap-x-2">
                    <Link href={MARKETING_CONSENT_DOC_PATH} className="text-sam-primary underline">
                      {t("notifications_marketing_view_doc")}
                    </Link>
                    {marketingAt && (marketingSource === "settings" || marketingSource === "signup") ? (
                      <span className="text-sam-meta" data-testid="notif-marketing-changed-at">
                        {t("notifications_marketing_changed_at", { at: formatConsentTimePht(marketingAt) })}
                      </span>
                    ) : marketingAt && marketingSource === "existing_member_default" ? (
                      // 회원이 바꾼 적 없음 — 일괄 적용 시각을 「마지막 변경」으로 보이지 않는다(재감사 D-6)
                      <span className="text-sam-meta" data-testid="notif-marketing-changed-at">
                        {t("notifications_marketing_existing_default", { date: formatConsentTimePht(marketingAt).slice(0, 10) })}
                      </span>
                    ) : null}
                  </span>
                </>
              }
            >
              <span className="flex shrink-0 items-center gap-2">
                <span
                  className={`text-[13px] font-semibold ${marketingOn ? "text-sam-primary" : "text-sam-muted"}`}
                  data-testid="notif-marketing-state"
                >
                  {marketingOn ? t("notifications_marketing_state_on") : t("notifications_marketing_state_off")}
                </span>
                <MyToggle checked={marketingOn} ariaLabel={marketingTitle} onChange={toggleMarketing} />
              </span>
            </ToggleRow>
          </SettingsSection>
          {domainRows.map((group, gi) => (
            <SettingsSection
              key={gi}
              title={
                gi === 0
                  ? t("mypage_s11_group_trade")
                  : gi === 1
                    ? t("mypage_s11_group_order")
                    : t("mypage_s11_group_community")
              }
              titleClassName="!text-[12px] !font-semibold"
            >
              {group.map((row) => (
                <ToggleRow
                  key={row.key}
                  label={t(row.labelKey)}
                  hint={row.hintKey ? t(row.hintKey) : undefined}
                  testId={`notif-row-${row.key}`}
                >
                  {renderDomainToggle(row.key, t(row.labelKey))}
                </ToggleRow>
              ))}
              {/* 정보 공유 키워드 알림 관리 (info-share-read-audit-2026-12-05 §7 · 레거시 「키워드 알림 설정」) */}
              {gi === 2 ? (
                <Link
                  href="/mypage/section/settings/keyword-alerts"
                  className="flex min-h-[44px] items-center justify-between gap-3 px-3 py-2.5"
                  data-testid="notif-row-keyword-alerts"
                >
                  <span className="text-[15px] font-semibold text-sam-fg">{t("community_keyword_alert_manage")}</span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-sam-muted" aria-hidden />
                </Link>
              ) : null}
            </SettingsSection>
          ))}
        </>
      )}

      <SettingsSection title={t("notifications_email_group")} titleClassName="!text-[12px] !font-semibold">
        {!commerceEmailLoaded ? (
          <ToggleRow label={t("notifications_commerce_email")}>
            <span className="h-[31px] w-[51px] shrink-0 rounded-full bg-sam-border-soft/70 motion-safe:animate-pulse" />
          </ToggleRow>
        ) : null}
        {commerceEmailLoaded && commerceEmailShowRow ? (
          <ToggleRow
            label={t("notifications_commerce_email")}
            hint={
              <>
                {t("notifications_commerce_email_desc")}
                {commerceEmailColumnMissing ? (
                  <span className="mt-1 block text-[11px] leading-snug text-sam-warning">
                    {t("settings_notif_db_migration")}
                  </span>
                ) : null}
                {commerceEmailPatchError ? (
                  <span className="mt-1 block text-[11px] leading-snug text-sam-danger">{commerceEmailPatchError}</span>
                ) : null}
              </>
            }
          >
            <MyToggle
              checked={commerceEmailOn}
              disabled={commerceEmailColumnMissing}
              ariaLabel={t("notifications_commerce_email")}
              onChange={async (next) => {
                setCommerceEmailPatchError(null);
                try {
                  const res = await fetch("/api/me/profile/notification-email", {
                    method: "PATCH",
                    credentials: "include",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ notify_commerce_email: next }),
                  });
                  const j = await res.json().catch(() => ({}));
                  if (res.ok && j?.ok) {
                    setCommerceEmailOn(next);
                    return true;
                  }
                  if (j?.error === "column_missing") setCommerceEmailColumnMissing(true);
                  else if (j?.error === "profile_not_found") setCommerceEmailPatchError(t("notifications_profile_missing"));
                  return false;
                } catch {
                  return false;
                }
              }}
            />
          </ToggleRow>
        ) : null}
      </SettingsSection>

      <SettingsSection title={t("notifications_dnd")} titleClassName="!text-[12px] !font-semibold">
        {domainLoaded && !domainError ? (
          <ToggleRow label={t("settings_notif_quiet_hours")} hint={t("settings_notif_quiet_hint")}>
            {renderDomainToggle("quiet_hours_enabled", t("settings_notif_quiet_hours"))}
          </ToggleRow>
        ) : null}
        {domainLoaded && !domainError && domain.quiet_hours_enabled ? (
          <div className="flex flex-wrap items-center gap-2 border-b border-sam-border-soft px-3 py-2.5">
            <input
              type="time"
              aria-label={t("settings_notif_quiet_hours")}
              value={domain.quiet_hours_start}
              onChange={(e) => void saveQuietTime("quiet_hours_start", e.target.value)}
              className={timeInputClass}
            />
            <span className="text-sam-muted">~</span>
            <input
              type="time"
              aria-label={t("settings_notif_quiet_hours")}
              value={domain.quiet_hours_end}
              onChange={(e) => void saveQuietTime("quiet_hours_end", e.target.value)}
              className={timeInputClass}
            />
          </div>
        ) : null}
        <ToggleRow label={t("notifications_use")}>
          <MyToggle
            checked={settings.do_not_disturb_enabled === true}
            ariaLabel={t("notifications_dnd")}
            onChange={(next) => saveUserSetting({ do_not_disturb_enabled: next })}
          />
        </ToggleRow>
        {settings.do_not_disturb_enabled === true ? (
          <div className="flex flex-wrap items-center gap-2 border-b border-sam-border-soft px-3 py-2.5">
            <input
              type="time"
              aria-label={t("notifications_dnd")}
              value={settings.do_not_disturb_start ?? "22:00"}
              onChange={(e) => void saveUserSetting({ do_not_disturb_start: e.target.value })}
              className={timeInputClass}
            />
            <span className="text-sam-muted">~</span>
            <input
              type="time"
              aria-label={t("notifications_dnd")}
              value={settings.do_not_disturb_end ?? "08:00"}
              onChange={(e) => void saveUserSetting({ do_not_disturb_end: e.target.value })}
              className={timeInputClass}
            />
          </div>
        ) : null}
      </SettingsSection>

      {domainLoaded && !domainError ? (
        <SettingsSection title={t("mypage_s11_group_sound")} titleClassName="!text-[12px] !font-semibold">
          <ToggleRow label={t("settings_notif_inapp_sound")}>
            {renderDomainToggle("sound_enabled", t("settings_notif_inapp_sound"))}
          </ToggleRow>
          {/* D-Q3 — 진동 끔은 일반 알림 푸시(Android 진동 없는 채널)에 반영된다. iOS 진동은 OS 설정. */}
          <ToggleRow label={t("settings_notif_vibration")}>
            {renderDomainToggle("vibration_enabled", t("settings_notif_vibration"))}
          </ToggleRow>
        </SettingsSection>
      ) : null}
    </div>
  );
}
