/**
 * telRING 통화 시간 표시 (Owner 2026-12-02 · 설계 §5) — 「8분 53초」·「1시간 2분」 (초만 쓰지 않는다). Client-safe.
 * 시간 기준 = 통화 세션 `answered_at → ended_at` (통화 기록·강제 종료 화면과 방 상세가 같은 값).
 */
import { translate } from "@/lib/i18n/messages";

export function formatAdminCallDuration(seconds: number | null | undefined, ko: boolean): string {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) return "—";
  const lang = ko ? "ko" : "en";
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return translate(lang, "admin_telring_duration_hms", { h, m });
  if (m > 0) return translate(lang, "admin_telring_duration_ms", { m, s });
  return translate(lang, "admin_telring_duration_s", { s });
}
