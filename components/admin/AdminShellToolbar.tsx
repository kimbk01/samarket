"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import {
  writeSidebarExpanded,
  readAlarmMuted,
  readSoundAllowedOnce,
  subscribeAlarmMuted,
  subscribeSoundAllowedOnce,
  writeAlarmMuted,
} from "@/lib/admin-ui-prefs";
import { subscribeAdminSoundStatus, type AdminSoundStatus } from "@/lib/admin/sound/admin-sound-player";

function IconSidebarOpen() {
  return (
    <svg
      className="h-5 w-5"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <rect x="3" y="4" width="18" height="16" rx="1" />
      <line x1="9" y1="4" x2="9" y2="20" />
      <polyline points="14 10 11 12 14 14" />
    </svg>
  );
}

function IconSidebarClose() {
  return (
    <svg
      className="h-5 w-5"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <rect x="3" y="4" width="18" height="16" rx="1" />
      <line x1="9" y1="4" x2="9" y2="20" />
      <polyline points="11 10 14 12 11 14" />
    </svg>
  );
}

/**
 * 알림음 켜짐 = 스피커 + 음파 · 꺼짐 = 스피커 + X (어드민 감사 마무리 R1 — Owner 지적: 처리 대기 종과 같은 종 모양이라 구분 안 됨).
 * 헤더 아이콘 셋: 알림음(스피커) · 받은 알림(받은 편지함) · 처리 대기(종) — 모양이 모두 다르다.
 */
function IconSpeakerOn() {
  return (
    <svg
      className="h-5 w-5"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      data-admin-sound-icon="speaker-on"
    >
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
      <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
      <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
    </svg>
  );
}

function IconSpeakerOff() {
  return (
    <svg
      className="h-5 w-5"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      data-admin-sound-icon="speaker-off"
    >
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
      <line x1="22" y1="9" x2="16" y2="15" />
      <line x1="16" y1="9" x2="22" y2="15" />
    </svg>
  );
}

const iconBtnClass =
  "inline-flex h-9 w-9 shrink-0 items-center justify-center border border-sam-border bg-sam-surface text-sam-fg hover:bg-sam-app hover:text-sam-fg";
/** 알림음이 꺼진 동안 — 꺼짐이 한눈에 보이게 경고색 (긴급 배달 경고도 울리지 않음) */
const iconBtnMutedClass =
  "inline-flex h-9 w-9 shrink-0 items-center justify-center border border-sam-warning bg-sam-warning-soft text-sam-warning hover:bg-sam-app";

export function AdminShellToolbar({
  sidebarExpanded,
  onSidebarExpandedChange,
}: {
  sidebarExpanded: boolean;
  onSidebarExpandedChange: (expanded: boolean) => void;
}) {
  const { t } = useI18n();
  const [alarmMuted, setAlarmMuted] = useState(false);

  useEffect(() => {
    setAlarmMuted(readAlarmMuted());
    /** 다른 탭에서 끄고 켠 값도 바로 표시 (같은 저장값을 소리 판정이 읽는다) */
    return subscribeAlarmMuted(setAlarmMuted);
  }, []);

  /**
   * 한 번 허용한 브라우저가 새로고침 뒤 아직 잠겨 있으면 띠 대신 스피커에 작은 「막힘」 점 + title 안내
   * (Owner 2026-12-04 「허용했는데 새로고침하면 계속 뜬다」 · 띠 판정은 `AdminOpsSoundBanner`). 첫 클릭·키 입력으로 풀리면 사라진다.
   */
  const [soundStatus, setSoundStatus] = useState<AdminSoundStatus>("unknown");
  const [soundAllowedOnce, setSoundAllowedOnce] = useState(false);
  useEffect(() => {
    setSoundAllowedOnce(readSoundAllowedOnce());
    const offAllowed = subscribeSoundAllowedOnce(setSoundAllowedOnce);
    const offStatus = subscribeAdminSoundStatus(setSoundStatus);
    return () => {
      offStatus();
      offAllowed();
    };
  }, []);
  const soundBlockedDot = !alarmMuted && soundAllowedOnce && soundStatus === "blocked";

  const toggleSidebar = () => {
    const next = !sidebarExpanded;
    onSidebarExpandedChange(next);
    writeSidebarExpanded(next);
  };

  const toggleAlarm = () => {
    const next = !alarmMuted;
    setAlarmMuted(next);
    writeAlarmMuted(next);
  };

  const sidebarToggleLabel = sidebarExpanded
    ? t("admin_shell_sidebar_collapse")
    : t("admin_shell_sidebar_expand");

  /** 누르면 일어나는 일 = 이름 (꺼져 있으면 「알림음 켜기」, 켜져 있으면 「알림음 끄기」) */
  const alarmLabel = alarmMuted ? t("admin_shell_alarm_unmute") : t("admin_shell_alarm_mute");

  return (
    <div className="flex items-center gap-0.5 sm:gap-1">
      <button
        type="button"
        onClick={toggleSidebar}
        aria-pressed={sidebarExpanded}
        aria-label={sidebarToggleLabel}
        className={`${iconBtnClass} max-[1024px]:hidden rounded-sm`}
        title={sidebarToggleLabel}
      >
        {sidebarExpanded ? <IconSidebarClose /> : <IconSidebarOpen />}
      </button>
      <button
        type="button"
        onClick={toggleAlarm}
        aria-pressed={alarmMuted}
        aria-label={alarmLabel}
        className={`relative ${alarmMuted ? iconBtnMutedClass : iconBtnClass}`}
        title={
          alarmMuted
            ? t("admin_shell_alarm_muted_title")
            : soundBlockedDot
              ? t("admin_sound_blocked_dot_title")
              : alarmLabel
        }
        data-admin-alarm-toggle="1"
        data-admin-alarm-muted={alarmMuted ? "1" : "0"}
      >
        {alarmMuted ? <IconSpeakerOff /> : <IconSpeakerOn />}
        {soundBlockedDot ? (
          <span
            aria-hidden
            data-admin-sound-blocked-dot="1"
            className="pointer-events-none absolute right-1 top-1 h-2 w-2 rounded-full bg-sam-warning"
          />
        ) : null}
      </button>
    </div>
  );
}
