/**
 * 시스템 상태 「예약 작업」 (감사 v3 6-2) — 이름·주기 말 (순수, 화면 공용).
 * 목록 원본(`vercel.json`)은 서버 전용 `scheduled-jobs.server.ts` 가 읽어 API 응답 `crons` 로만 보낸다 (클라이언트 번들에 넣지 않음).
 * 「마지막 실행」 원장은 아직 없다 (Owner 결정 5: 표 신설 전 「기록 없음」).
 */
import type { MessageKey } from "@/lib/i18n/message-key";

export type AdminScheduledJob = { path: string; schedule: string };

/** 예약 작업 이름 — 주소 끝 이름 → 카탈로그 키 (없으면 화면이 주소를 그대로 보인다) */
export const ADMIN_SCHEDULED_JOB_NAME_KEYS: Readonly<Record<string, MessageKey>> = {
  "/api/cron/notification-campaigns-dispatch-scheduled": "admin_runtime_cron_name_notification_campaigns",
  "/api/cron/commerce-notification-push-handoff": "admin_runtime_cron_name_commerce_push",
  "/api/cron/delivery-ads-schedule-transitions": "admin_runtime_cron_name_delivery_ads_schedule",
  "/api/community-messenger/calls/sessions/stale-cleanup": "admin_runtime_cron_name_call_cleanup",
  "/api/cron/notification-push-handoff": "admin_runtime_cron_name_push",
  "/api/cron/moim-schedules": "admin_runtime_cron_name_moim_schedules",
  "/api/cron/community-import-collect": "admin_runtime_cron_name_import_collect",
  "/api/cron/community-import-publish": "admin_runtime_cron_name_import_publish",
  "/api/cron/store-currency-recognition-reconcile": "admin_runtime_cron_name_store_currency",
  "/api/cron/admin-notification-delivery": "admin_runtime_cron_name_admin_notifications",
  "/api/cron/stores-discovery-schedule-transitions": "admin_runtime_cron_name_discovery_schedule",
  "/api/cron/stores-discovery-popularity-expire": "admin_runtime_cron_name_discovery_popularity",
  "/api/cron/stores-discovery-coverage-rebuild": "admin_runtime_cron_name_discovery_coverage",
  "/api/cron/trade-promotion-orders-expire": "admin_runtime_cron_name_trade_promo_expire",
  "/api/cron/feed-ad-requests-review-expire": "admin_runtime_cron_name_feed_ad_expire",
  "/api/cron/community-promotion-orders-expire": "admin_runtime_cron_name_community_promo_expire",
  "/api/cron/store-orders-auto-complete": "admin_runtime_cron_name_orders_auto_complete",
  "/api/cron/store-orders-minute-tick": "admin_runtime_cron_name_orders_minute",
  "/api/cron/store-orders-sla-scan": "admin_runtime_cron_name_orders_sla",
  "/api/cron/delivery-alert-sync": "admin_runtime_cron_name_delivery_alert_sync",
  "/api/cron/store-product-images-orphan-gc": "admin_runtime_cron_name_product_images_gc",
  "/api/cron/community-post-images-gc": "admin_runtime_cron_name_post_images_gc",
  "/api/cron/messenger-video-orphan-gc": "admin_runtime_cron_name_messenger_video_gc",
  "/api/cron/launch-intro-drafts-gc": "admin_runtime_cron_name_intro_drafts_gc",
  "/api/cron/app-releases-sync": "admin_runtime_cron_name_app_releases",
  "/api/cron/messenger-contacts-maintenance": "admin_runtime_cron_name_contacts",
  "/api/cron/crew-rep-daily-recompute": "admin_runtime_cron_name_crew_rep",
  "/api/cron/hourly-anomaly-watch": "admin_runtime_cron_name_anomaly_watch",
  "/api/cron/request-budget-watch": "admin_runtime_cron_name_request_budget",
  "/api/cron/data-retention": "admin_runtime_cron_name_data_retention",
  /** 08:10 PHT(00:10 UTC) — 만료 함수 기준 시각(기준일 00:00 UTC = 08:00 PHT) 뒤에 돌려 일찍 빠지는 적립분이 없게 (설계 「00:10 PHT」에서 옮김 · 2026-12-04) */
  "/api/cron/point-expire": "admin_runtime_cron_name_point_expire",
};

/** 주기를 말로 — 키 + 변수. 모르는 꼴은 원문(cron)을 그대로 보인다. 시각은 PHT(UTC+8). */
export type AdminCronScheduleText = { key: MessageKey; vars?: Record<string, string | number> } | { raw: string };

const PHT_OFFSET_HOURS = 8;
const pad2 = (n: number) => String(n).padStart(2, "0");
const isInt = (s: string) => /^\d+$/.test(s);

export function describeCronSchedulePht(schedule: string): AdminCronScheduleText {
  const parts = schedule.trim().split(/\s+/);
  if (parts.length !== 5) return { raw: schedule };
  const [min, hour, dom, mon, dow] = parts as [string, string, string, string, string];
  if (dom !== "*" || mon !== "*" || dow !== "*") return { raw: schedule };
  if (min === "*" && hour === "*") return { key: "admin_runtime_cron_every_minute" };
  const everyMin = /^\*\/(\d+)$/.exec(min);
  if (everyMin && hour === "*") return { key: "admin_runtime_cron_every_n_minutes", vars: { n: Number(everyMin[1]) } };
  if (isInt(min) && hour === "*") return { key: "admin_runtime_cron_hourly_at", vars: { minute: pad2(Number(min)) } };
  const everyHour = /^\*\/(\d+)$/.exec(hour);
  if (isInt(min) && everyHour) {
    return { key: "admin_runtime_cron_every_n_hours", vars: { n: Number(everyHour[1]), minute: pad2(Number(min)) } };
  }
  if (isInt(min) && isInt(hour)) {
    const h = (Number(hour) + PHT_OFFSET_HOURS) % 24;
    return { key: "admin_runtime_cron_daily_at", vars: { time: `${pad2(h)}:${pad2(Number(min))}` } };
  }
  return { raw: schedule };
}
