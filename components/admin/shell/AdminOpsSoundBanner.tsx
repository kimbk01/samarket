"use client";

/**
 * 관리자 운영 알림음 잠금 해제 + 「알림음 켜기」 띠 — 감사 SD4·SD5·SD9 (docs/audit/admin-full-audit-2026-12-03.md §5-1).
 *
 * - 셸이 열리면 소리 없이 상태만 본다. 브라우저가 소리를 막고 있으면 헤더 아래에 띠를 보인다.
 * - 화면 어디든 누르거나(pointerdown·touchend) 키를 누르면(keydown) 소리 없이 잠금을 푼다 — running 이 되면 띠가 사라진다.
 * - 띠의 「알림음 켜기」는 사용자가 누른 순간 잠금을 풀고 관리자 운영 소리를 1번 들려준다(시험 소리).
 * - 재생이 막히면(Safari·iPad 등) 재생기가 상태를 「막힘」으로 바꿔 띠가 다시 보인다.
 * 잠금 해제 HARD LOCK(docs/dibay-notification-sound-silent-unlock-hard-lock.md): 잠금 해제는 소리 없음·알림 파일 사용 안 함 —
 * 알림 파일 디코드는 잠금이 풀린 뒤 따로(`prewarmAdminOpsSound`), 시험 소리는 사용자가 띠 버튼을 눌렀을 때만.
 */

import { useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import {
  ADMIN_OPS_SOUND_EVENT_FALLBACK,
  ADMIN_OPS_SOUND_EVENT_KEYS,
} from "@/lib/admin/admin-ops-sound-event-key";
import {
  reportAdminOpsSelfAudioReady,
  subscribeAdminOpsLeader,
  subscribeAdminOpsLeaderInfo,
  type AdminOpsLeaderInfo,
} from "@/lib/admin/sound/admin-ops-sound-leader";
import {
  enableAdminSoundWithTest,
  getAdminSoundStatus,
  prewarmAdminOpsSound,
  probeAdminSoundStatus,
  subscribeAdminSoundStatus,
  unlockAdminSound,
  type AdminSoundStatus,
} from "@/lib/admin/sound/admin-sound-player";

export function AdminOpsSoundBanner() {
  const { t } = useI18n();
  const [status, setStatus] = useState<AdminSoundStatus>("unknown");
  const [failed, setFailed] = useState(false);
  const [isLeader, setIsLeader] = useState(true);
  const [leaderInfo, setLeaderInfo] = useState<AdminOpsLeaderInfo>({ audioReady: null });

  /** 담당 선출에 이 탭 소리 상태를 알린다 — 소리 막힌 담당 탭은 풀린 보이는 탭이 가져간다(재감사 2) */
  useEffect(() => {
    const offLeader = subscribeAdminOpsLeader(setIsLeader);
    const offInfo = subscribeAdminOpsLeaderInfo(setLeaderInfo);
    return () => {
      offInfo();
      offLeader();
    };
  }, []);
  useEffect(() => {
    reportAdminOpsSelfAudioReady(status === "ready");
  }, [status]);

  useEffect(() => {
    probeAdminSoundStatus();
    const off = subscribeAdminSoundStatus(setStatus);
    const onGesture = () => {
      if (getAdminSoundStatus() === "ready") return;
      void unlockAdminSound();
    };
    window.addEventListener("pointerdown", onGesture, { passive: true });
    window.addEventListener("touchend", onGesture, { passive: true });
    window.addEventListener("keydown", onGesture);
    return () => {
      off();
      window.removeEventListener("pointerdown", onGesture);
      window.removeEventListener("touchend", onGesture);
      window.removeEventListener("keydown", onGesture);
    };
  }, []);

  useEffect(() => {
    if (status !== "ready") return;
    setFailed(false);
    for (const key of ADMIN_OPS_SOUND_EVENT_KEYS) void prewarmAdminOpsSound(key);
  }, [status]);

  /**
   * 띠: 이 탭 소리가 막혔거나, 이 탭은 담당이 아닌데 담당 탭 소리가 막혀 있을 때.
   * (담당이 아닌 탭에서 누르면 이 탭이 풀리고 → 소리 막힌 담당을 가져와 이 탭이 울린다)
   */
  const leaderBlocked = !isLeader && leaderInfo.audioReady === false;
  if (status !== "blocked" && !leaderBlocked) return null;

  return (
    <div
      role="status"
      data-admin-sound-banner="1"
      className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--admin-console-border)] bg-sam-warning-soft px-3 py-1.5 text-[13px] text-sam-warning sm:px-4"
    >
      <span className="min-w-0">{failed ? t("admin_sound_enable_failed") : t("admin_sound_blocked_banner")}</span>
      <AdminActionButton
        size="sm"
        variant="secondary"
        onClick={() => {
          void enableAdminSoundWithTest(ADMIN_OPS_SOUND_EVENT_FALLBACK).then((ok) => setFailed(!ok));
        }}
      >
        {t("admin_sound_enable_cta")}
      </AdminActionButton>
    </div>
  );
}
