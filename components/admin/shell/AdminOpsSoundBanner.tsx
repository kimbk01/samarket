"use client";

/**
 * 관리자 운영 알림음 잠금 해제 + 「소리 허용」 띠 — 감사 SD4·SD5·SD9 (docs/audit/admin-full-audit-2026-12-03.md §5-1).
 *
 * - 셸이 열리면 소리 없이 상태만 본다. 브라우저가 소리를 막고 있으면 헤더 아래에 낮은 띠(한 줄)를 보인다 —
 *   문구 = 「브라우저가 소리를 막고 있어요」 계열(재감사: 헤더 끄기 표시 「알림음 꺼짐」과 겹치지 않게).
 * - 한 번 허용한 브라우저 (Owner 2026-12-04 「허용했는데 새로고침하면 계속 뜬다」): 크롬은 새로고침마다 첫 입력 전까지 소리를
 *   막는다(페이지가 영구 허용으로 바꿀 방법 없음). 그래서 띠 「소리 허용」을 누르거나 잠금이 실제로 풀리면(running)
 *   `admin-sound-allowed-once` 에 기억하고, 기억이 있으면 띠 대신 헤더 스피커의 작은 「막힘」 점만 보인다(`AdminShellToolbar`).
 *   띠는 ① 이 브라우저에서 한 번도 허용한 적이 없을 때 ② 잠긴 채 운영 알림이 와서 소리를 못 냈을 때(`admin-ops-sound-missed`)만.
 *   ② 놓침은 담당 탭에서 생기지만 모든 관리자 탭에 전해진다(`admin-ops-sound-missed` · 재감사 v2 §1-3) — 보고 있는 탭이 담당이 아니어도 띠·깜빡임.
 *   ② 때는 탭 제목도 1초 간격으로 「새 알림 — 소리 막힘」과 원래 제목을 번갈아 보인다 — 잠금이 풀리거나 탭에 포커스가 오면 멈춘다.
 *   localStorage 를 못 쓰면 기억이 없는 것으로 보고 예전처럼 띠를 보인다.
 * - 헤더 「알림음 끄기」로 끈 상태(`admin-alarm-muted`)면 띠를 보이지 않는다 — 꺼짐은 헤더가 이미 알려 준다(재감사).
 * - 화면 어디든 누르거나(pointerdown·touchend) 키를 누르면(keydown) 소리 없이 잠금을 푼다 — running 이 되면 띠가 사라진다.
 * - 띠 버튼 「소리 허용」= 브라우저 잠금 해제만(소리 없음 · 헤더 끄기 저장값은 건드리지 않음 · 재감사).
 * - 재생이 막히면(Safari·iPad 등) 재생기가 상태를 「막힘」으로 바꿔 띠가 다시 보인다.
 * 잠금 해제 HARD LOCK(docs/dibay-notification-sound-silent-unlock-hard-lock.md): 잠금 해제는 소리 없음·알림 파일 사용 안 함 —
 * 알림 파일 디코드는 잠금이 풀린 뒤 따로(`prewarmAdminOpsSound`).
 */

import { useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { ADMIN_OPS_SOUND_EVENT_KEYS } from "@/lib/admin/admin-ops-sound-event-key";
import {
  readAlarmMuted,
  readSoundAllowedOnce,
  subscribeAlarmMuted,
  subscribeSoundAllowedOnce,
  writeSoundAllowedOnce,
} from "@/lib/admin-ui-prefs";
import { clearAdminOpsSoundMissed, subscribeAdminOpsSoundMissed } from "@/lib/admin/sound/admin-ops-sound-missed";
import {
  reportAdminOpsSelfAudioReady,
  subscribeAdminOpsLeader,
  subscribeAdminOpsLeaderInfo,
  type AdminOpsLeaderInfo,
} from "@/lib/admin/sound/admin-ops-sound-leader";
import {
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
  const [alarmMuted, setAlarmMuted] = useState(false);
  /** 이 브라우저에서 한 번이라도 허용했는지 — 있으면 새로고침 뒤 띠 대신 헤더 점 */
  const [allowedOnce, setAllowedOnce] = useState(readSoundAllowedOnce);
  /** 잠긴 채 소리를 못 낸 운영 알림 건수 — 0 보다 크면 기억이 있어도 띠 + 탭 제목 깜빡임 */
  const [missedCount, setMissedCount] = useState(0);

  /** 헤더 「알림음 끄기」 저장값 — 같은 탭·다른 탭 변경 모두 */
  useEffect(() => {
    setAlarmMuted(readAlarmMuted());
    return subscribeAlarmMuted(setAlarmMuted);
  }, []);

  useEffect(() => {
    setAllowedOnce(readSoundAllowedOnce());
    const offAllowed = subscribeSoundAllowedOnce(setAllowedOnce);
    const offMissed = subscribeAdminOpsSoundMissed(setMissedCount);
    return () => {
      offMissed();
      offAllowed();
    };
  }, []);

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
    /** 잠금이 실제로 풀림(running) = 허용 기억 · 놓친 알림 표시 끝 */
    writeSoundAllowedOnce();
    clearAdminOpsSoundMissed();
    setFailed(false);
    for (const key of ADMIN_OPS_SOUND_EVENT_KEYS) void prewarmAdminOpsSound(key);
  }, [status]);

  /**
   * 잠긴 채 알림을 놓쳤으면 탭 제목을 깜빡인다 — 잠금이 풀리면(놓침 0) 또는 탭에 포커스가 오면 멈춘다.
   * 놓침은 모든 관리자 탭에 전해진다(재감사 v2 §1-3) — 이 탭 소리가 풀려 있어도 담당 탭 소리가 막혀 있으면 깜빡인다.
   */
  const missedTabTitle = t("admin_sound_missed_tab_title");
  const leaderBlocked = !isLeader && leaderInfo.audioReady === false;
  const blinkTitle = missedCount > 0 && !alarmMuted && (status !== "ready" || leaderBlocked);
  useEffect(() => {
    if (!blinkTitle || typeof document === "undefined") return;
    let original = document.title === missedTabTitle ? "" : document.title;
    let showingMissed = true;
    document.title = missedTabTitle;
    const timer = window.setInterval(() => {
      const current = document.title;
      /** 깜빡이는 중 화면 이동으로 제목이 바뀌면 그 제목을 원래 제목으로 */
      if (current !== missedTabTitle && current !== original) original = current;
      showingMissed = !showingMissed;
      document.title = showingMissed ? missedTabTitle : original;
    }, 1_000);
    let stopped = false;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", stop);
      if (document.title === missedTabTitle) document.title = original;
    };
    window.addEventListener("focus", stop);
    return stop;
    // missedCount: 놓친 알림이 또 오면(포커스로 멈춘 뒤라도) 다시 깜빡인다
  }, [blinkTitle, missedCount, missedTabTitle]);

  /**
   * 띠: 이 탭 소리가 막혔거나, 이 탭은 담당이 아닌데 담당 탭 소리가 막혀 있을 때.
   * (담당이 아닌 탭에서 누르면 이 탭이 풀리고 → 소리 막힌 담당을 가져와 이 탭이 울린다)
   * 단, 이 브라우저에서 한 번 허용했으면 잠긴 채 알림을 놓쳤을 때만 — 평소엔 헤더 「막힘」 점만.
   * 헤더로 끈 상태면 보이지 않는다 — 꺼짐은 헤더가 알려 준다.
   */
  if (alarmMuted) return null;
  if (status !== "blocked" && !leaderBlocked) return null;
  if (allowedOnce && missedCount === 0) return null;

  return (
    <div
      role="status"
      data-admin-sound-banner="1"
      className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-0.5 border-t border-[var(--admin-console-border)] bg-sam-warning-soft px-3 py-0.5 text-[12px] leading-5 text-sam-warning sm:px-4"
    >
      <span className="min-w-0">{failed ? t("admin_sound_enable_failed") : t("admin_sound_blocked_banner")}</span>
      <AdminActionButton
        size="xs"
        variant="secondary"
        onClick={() => {
          // 브라우저 잠금 해제만 (소리 없음 · 헤더 끄기 저장값 그대로) · 누름 = 허용 기억
          writeSoundAllowedOnce();
          void unlockAdminSound().then((ok) => setFailed(!ok));
        }}
      >
        {t("admin_sound_enable_cta")}
      </AdminActionButton>
    </div>
  );
}
