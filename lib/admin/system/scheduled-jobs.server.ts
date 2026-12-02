import "server-only";
/**
 * 시스템 상태 「예약 작업」 목록 원본 = 저장소 `vercel.json` crons (빌드 때 서버 번들에만 묶인다 — 감사 v3 6-2 재감사).
 */
import vercelConfig from "@/vercel.json";
import type { AdminScheduledJob } from "@/lib/admin/system/scheduled-jobs";

export const ADMIN_SCHEDULED_JOBS: readonly AdminScheduledJob[] = (
  (vercelConfig as { crons?: { path?: unknown; schedule?: unknown }[] }).crons ?? []
)
  .filter((c) => typeof c.path === "string" && typeof c.schedule === "string")
  .map((c) => ({ path: String(c.path), schedule: String(c.schedule) }));
