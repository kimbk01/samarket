import type { SupabaseClient } from "@supabase/supabase-js";
import { previewCampaignAudience } from "@/lib/admin/notification-campaigns/campaign-audience-preview";
import { buildCampaignContentSnapshot } from "@/lib/admin/notification-campaigns/campaign-content-snapshot";
import {
  audiencePreviewToSnapshot,
  ensureCampaignOccurrence,
  newOccurrenceIdempotencyKey,
} from "@/lib/admin/notification-campaigns/campaign-occurrence-service";
import type { CampaignSendMode } from "@/lib/admin/notification-campaigns/campaign-occurrence-types";
import { computeNextRecurrenceScheduledFor } from "@/lib/admin/notification-campaigns/campaign-recurrence";
import type { CampaignChannel } from "@/lib/admin/notification-campaigns/campaign-types";
import { ensureCampaignTargetsForSelectedUsers } from "@/lib/admin/notification-campaigns/run-campaign-send-batch";
import {
  normalizeSelectedUserIds,
  readSelectedUserIdsFromPayload,
} from "@/lib/admin/notification-campaigns/selected-user-ids";
import { dbErrorCode } from "@/lib/security/internal-error-code";

export type CreateCampaignInput = {
  title: string;
  body: string;
  type: "notice" | "marketing" | "system";
  target_type: string;
  channel: CampaignChannel;
  deeplink_url: string | null;
  web_url: string | null;
  push_image_url: string | null;
  in_app_image_url: string | null;
  segment_region_code: string | null;
  target_payload: Record<string, unknown>;
  send_mode: CampaignSendMode;
  scheduled_at: string | null;
  is_qa?: boolean;
  recurrence_kind?: string;
  recurrence_time?: string | null;
  recurrence_timezone?: string;
  recurrence_start_at?: string | null;
  recurrence_end_at?: string | null;
  recurrence_max_count?: number | null;
  recurrence_weekday?: number | null;
  target_user_ids?: string[];
  create_request_id: string | null;
  save_as_draft?: boolean;
  /** 범위판 구분 — 'community' 만 저장 (null·없음 = 공통, 칸을 쓰지 않음) */
  service_domain?: "community" | null;
};

function readCreateRequestId(existing: string | null | undefined): string | null {
  const v = existing?.trim();
  return v ? v.slice(0, 128) : null;
}

export async function findCampaignByCreateRequestId(
  svc: SupabaseClient,
  createRequestId: string
): Promise<{ id: string } | null> {
  const { data } = await svc
    .from("admin_notification_campaigns")
    .select("id")
    .eq("create_request_id", createRequestId)
    .maybeSingle();
  return data?.id ? { id: String(data.id) } : null;
}

export async function createAdminNotificationCampaign(
  svc: SupabaseClient,
  adminUserId: string,
  input: CreateCampaignInput
): Promise<
  | { ok: true; campaignId: string; occurrenceId: string | null; replay: boolean }
  | { ok: false; error: string; status?: number }
> {
  if (input.send_mode === "scheduled" && input.scheduled_at) {
    const when = new Date(input.scheduled_at);
    if (Number.isNaN(when.getTime()) || when.getTime() <= Date.now()) {
      return { ok: false, error: "scheduled_at_must_be_future", status: 400 };
    }
  }

  const createRequestId = readCreateRequestId(input.create_request_id);
  if (createRequestId) {
    const existing = await findCampaignByCreateRequestId(svc, createRequestId);
    if (existing) {
      const { data: occ } = await svc
        .from("admin_notification_campaign_occurrences")
        .select("id")
        .eq("campaign_id", existing.id)
        .order("sequence_number", { ascending: false })
        .limit(1)
        .maybeSingle();
      return {
        ok: true,
        campaignId: existing.id,
        occurrenceId: occ?.id ? String(occ.id) : null,
        replay: true,
      };
    }
  }

  const legacyImage = input.in_app_image_url ?? input.push_image_url;
  const campaignStatus = input.save_as_draft
    ? "draft"
    : input.send_mode === "scheduled"
      ? "scheduled"
      : input.send_mode === "recurring"
        ? "active"
        : "draft";

  // DEF-03: persist selected_users on draft (and non-draft) so re-entry/send keep the same set.
  const selectedUserIds =
    input.target_type === "selected_users" ? normalizeSelectedUserIds(input.target_user_ids) : [];
  const targetPayload: Record<string, unknown> = {
    ...(input.target_payload && typeof input.target_payload === "object" && !Array.isArray(input.target_payload)
      ? input.target_payload
      : {}),
  };
  if (input.target_type === "selected_users") {
    if (selectedUserIds.length) targetPayload.selected_user_ids = selectedUserIds;
    else delete targetPayload.selected_user_ids;
  }

  const insertRow = {
    title: input.title,
    body: input.body,
    type: input.type,
    target_type: input.target_type,
    channel: input.channel,
    target_url: input.deeplink_url,
    image_url: legacyImage,
    deeplink_url: input.deeplink_url,
    web_url: input.web_url,
    push_image_url: input.push_image_url,
    in_app_image_url: input.in_app_image_url,
    scheduled_at: input.send_mode === "scheduled" ? input.scheduled_at : null,
    segment_region_code: input.target_type === "region" ? input.segment_region_code : null,
    status: campaignStatus,
    send_mode: input.send_mode,
    is_qa: input.is_qa === true,
    recurrence_kind: input.send_mode === "recurring" ? input.recurrence_kind ?? "weekly" : "none",
    recurrence_time: input.recurrence_time ?? "09:00",
    recurrence_timezone: input.recurrence_timezone ?? "Asia/Seoul",
    recurrence_start_at: input.recurrence_start_at ?? input.scheduled_at ?? new Date().toISOString(),
    recurrence_end_at: input.recurrence_end_at ?? null,
    recurrence_max_count: input.recurrence_max_count ?? null,
    recurrence_weekday: input.recurrence_weekday ?? null,
    create_request_id: createRequestId,
    created_by: adminUserId,
    updated_by: adminUserId,
    scheduled_by: input.send_mode === "scheduled" ? adminUserId : null,
    send_progress_offset: 0,
    priority: "normal",
    visibility_policy: "default",
    target_payload: targetPayload,
    ...(selectedUserIds.length ? { target_count: selectedUserIds.length } : {}),
    // 정보 공유 범위판에서 만든 알림만 칸을 쓴다 — 공통 알림 생성은 칸 없는 예전 DB 에서도 그대로 동작
    ...(input.service_domain ? { service_domain: input.service_domain } : {}),
    updated_at: new Date().toISOString(),
  };

  const { data: row, error } = await svc
    .from("admin_notification_campaigns")
    .insert(insertRow)
    .select("id")
    .maybeSingle();

  if (error) {
    if (error.code === "23505" && createRequestId) {
      const existing = await findCampaignByCreateRequestId(svc, createRequestId);
      if (existing) {
        return { ok: true, campaignId: existing.id, occurrenceId: null, replay: true };
      }
    }
    return { ok: false, error: dbErrorCode("save_failed", "[campaign-create-service]", error), status: 500 };
  }

  const campaignId = String((row as { id?: string })?.id ?? "");
  if (!campaignId) return { ok: false, error: "insert_failed", status: 500 };

  const campaignSnapshot = buildCampaignContentSnapshot({
    title: input.title,
    body: input.body,
    type: input.type,
    channel: input.channel,
    target_type: input.target_type,
    deeplink_url: input.deeplink_url,
    web_url: input.web_url,
    push_image_url: input.push_image_url,
    in_app_image_url: input.in_app_image_url,
    target_payload: targetPayload,
  });

  let occurrenceId: string | null = null;

  if (!input.save_as_draft) {
    const created = await createCampaignDispatchOccurrence(svc, {
      campaignId,
      adminUserId,
      recurrenceIndex: 1,
      idempotencyKey: newOccurrenceIdempotencyKey(`occ:${campaignId}:1`),
      snapshot: campaignSnapshot,
      audience: {
        type: input.type,
        target_type: input.target_type,
        channel: input.channel,
        segment_region_code: input.segment_region_code,
        target_user_ids: selectedUserIds.length ? selectedUserIds : input.target_user_ids,
      },
      selectedUserIds,
      schedule: input,
    });
    if (!created.ok) {
      return { ok: false, error: created.error, status: 500 };
    }
    occurrenceId = created.occurrenceId;
  }

  return { ok: true, campaignId, occurrenceId, replay: false };
}

export type CampaignScheduleInput = Pick<
  CreateCampaignInput,
  | "send_mode"
  | "scheduled_at"
  | "recurrence_kind"
  | "recurrence_time"
  | "recurrence_timezone"
  | "recurrence_start_at"
  | "recurrence_end_at"
  | "recurrence_max_count"
  | "recurrence_weekday"
>;

/** First due time for a schedule (null for immediate or an exhausted recurrence). */
export function resolveCampaignOccurrenceSchedule(
  schedule: CampaignScheduleInput,
  sequenceNumber: number,
  now = new Date()
): { triggerType: "immediate" | "scheduled" | "recurring"; scheduledFor: string | null } {
  if (schedule.send_mode === "scheduled") {
    return { triggerType: "scheduled", scheduledFor: schedule.scheduled_at };
  }
  if (schedule.send_mode === "recurring") {
    const next = computeNextRecurrenceScheduledFor(
      {
        kind: (schedule.recurrence_kind ?? "weekly") as "daily" | "weekly" | "monthly",
        timeLocal: (schedule.recurrence_time ?? "09:00").slice(0, 5),
        timezone: schedule.recurrence_timezone ?? "Asia/Seoul",
        startAt: schedule.recurrence_start_at ?? now.toISOString(),
        endAt: schedule.recurrence_end_at ?? null,
        maxCount: schedule.recurrence_max_count ?? null,
        weekday: schedule.recurrence_weekday ?? null,
      },
      now,
      sequenceNumber
    );
    return { triggerType: "recurring", scheduledFor: next?.toISOString() ?? null };
  }
  return { triggerType: "immediate", scheduledFor: null };
}

/**
 * Creates one dispatch occurrence (immediate / scheduled / recurring first slot) with the
 * audience snapshot and selected_users target rows. Shared by create (POST) and the
 * draft → schedule action (ADM-04).
 */
export async function createCampaignDispatchOccurrence(
  svc: SupabaseClient,
  input: {
    campaignId: string;
    adminUserId: string;
    /** 반복 발송이면 몇 번째 반복인지(최대 횟수 판정) — 회차 번호와 다르다(번호는 DB 가 배정). */
    recurrenceIndex: number;
    idempotencyKey: string;
    snapshot: Parameters<typeof ensureCampaignOccurrence>[1]["campaign"];
    audience: Parameters<typeof previewCampaignAudience>[1];
    selectedUserIds: string[];
    schedule: CampaignScheduleInput;
  }
): Promise<{ ok: true; occurrenceId: string; scheduledFor: string | null } | { ok: false; error: string }> {
  const preview = await previewCampaignAudience(svc, input.audience);
  const audienceSnapshot = audiencePreviewToSnapshot(preview, new Date().toISOString());
  const { triggerType, scheduledFor } = resolveCampaignOccurrenceSchedule(input.schedule, input.recurrenceIndex);

  const ensured = await ensureCampaignOccurrence(svc, {
    campaignId: input.campaignId,
    triggerType,
    scheduledFor,
    idempotencyKey: input.idempotencyKey,
    triggeredBy: input.adminUserId,
    campaign: input.snapshot,
    audienceSnapshot,
  });
  if (!ensured.ok) return { ok: false, error: ensured.error };

  if (input.selectedUserIds.length) {
    await ensureCampaignTargetsForSelectedUsers(
      svc,
      input.campaignId,
      ensured.occurrence.id,
      input.selectedUserIds
    );
  }
  return { ok: true, occurrenceId: ensured.occurrence.id, scheduledFor };
}

type OccurrenceSendCandidate = {
  id?: unknown;
  campaign_id?: unknown;
  trigger_type?: unknown;
  scheduled_for?: unknown;
};

/**
 * EVENT-12 / EVENT-09: manual SEND never claims a test occurrence or a scheduled/recurring
 * occurrence that is not yet due (the cron owns those).
 */
export function isManualSendableOccurrence(row: OccurrenceSendCandidate, nowMs = Date.now()): boolean {
  if (String(row.trigger_type ?? "").trim() === "test") return false;
  const scheduledFor = typeof row.scheduled_for === "string" ? Date.parse(row.scheduled_for) : NaN;
  if (Number.isFinite(scheduledFor) && scheduledFor > nowMs) return false;
  return true;
}

export async function resolveActiveOccurrenceForSend(
  svc: SupabaseClient,
  campaignId: string,
  occurrenceId?: string | null
): Promise<string | null> {
  const select = "id, campaign_id, trigger_type, scheduled_for, status";
  const explicit = occurrenceId?.trim();
  if (explicit) {
    const { data } = await svc
      .from("admin_notification_campaign_occurrences")
      .select(select)
      .eq("id", explicit)
      .maybeSingle();
    const row = data as (OccurrenceSendCandidate & { status?: unknown }) | null;
    if (!row || String(row.campaign_id ?? "") !== campaignId) return null;
    // 최종 감사 M-3 — 끝난(실패 포함) 회차를 같은 회차로 다시 보내지 않는다. 다시 보내기 = `resend`(새 알림)만.
    // 같은 회차를 다시 돌리면 이미 만든 알림함 행을 재사용해 앱 사용 중 회원에게 아무것도 안 보였다(I-3).
    if (String(row.status ?? "") === "failed") return null;
    return isManualSendableOccurrence(row) ? explicit : null;
  }
  const { data } = await svc
    .from("admin_notification_campaign_occurrences")
    .select(select)
    .eq("campaign_id", campaignId)
    .eq("status", "queued")
    .order("sequence_number", { ascending: false })
    .limit(20);
  const nowMs = Date.now();
  const row = ((data ?? []) as OccurrenceSendCandidate[]).find((r) =>
    isManualSendableOccurrence(r, nowMs)
  );
  return row?.id ? String(row.id) : null;
}

/**
 * EVENT-01: a draft campaign (incl. Event Push drafts) has no occurrence until it is sent.
 * Creates one immediate occurrence from the campaign's CURRENT content (same snapshot builder
 * as create). Sent/scheduled/active campaigns are never re-opened here.
 */
export async function ensureDraftCampaignSendOccurrence(
  svc: SupabaseClient,
  input: { campaignId: string; adminUserId: string; idempotencyKey: string }
): Promise<{ ok: true; occurrenceId: string } | { ok: false; error: string; status: number }> {
  const { data: camp, error } = await svc
    .from("admin_notification_campaigns")
    .select(
      "id, status, title, body, type, channel, target_type, segment_region_code, deeplink_url, web_url, push_image_url, in_app_image_url, target_payload"
    )
    .eq("id", input.campaignId)
    .maybeSingle();
  if (error) return { ok: false, error: "campaign_lookup_failed", status: 503 };
  const row = camp as Record<string, unknown> | null;
  if (!row || String(row.status ?? "") !== "draft") {
    return { ok: false, error: "occurrence_not_found", status: 404 };
  }
  if (String(row.channel ?? "") === "test_only") {
    // test_only campaigns are sent only through the test-send endpoint.
    return { ok: false, error: "test_only_use_test_send_endpoint", status: 409 };
  }
  const selectedUserIds = readSelectedUserIdsFromPayload(row.target_payload);
  if (String(row.target_type ?? "") === "selected_users" && selectedUserIds.length === 0) {
    // DEF-03: only reject when persisted selected_user_ids are missing.
    return { ok: false, error: "draft_selected_users_targets_missing", status: 409 };
  }
  // A campaign keeps status `draft` while its first real occurrence is sending (and legacy rows
  // stayed `draft` after sending). Any existing non-test occurrence means this campaign was
  // already sent or is being sent — never open a second real occurrence (double send).
  const { data: realOcc, error: realOccErr } = await svc
    .from("admin_notification_campaign_occurrences")
    .select("id")
    .eq("campaign_id", input.campaignId)
    .neq("trigger_type", "test")
    .limit(1);
  if (realOccErr) return { ok: false, error: "occurrence_lookup_failed", status: 503 };
  if (Array.isArray(realOcc) && realOcc.length > 0) {
    return { ok: false, error: "occurrence_already_exists", status: 409 };
  }
  const str = (v: unknown) => (typeof v === "string" ? v : null);
  const campaign = {
    title: String(row.title ?? ""),
    body: String(row.body ?? ""),
    type: String(row.type ?? ""),
    channel: String(row.channel ?? ""),
    target_type: String(row.target_type ?? ""),
    deeplink_url: str(row.deeplink_url),
    web_url: str(row.web_url),
    push_image_url: str(row.push_image_url),
    in_app_image_url: str(row.in_app_image_url),
    target_payload:
      row.target_payload && typeof row.target_payload === "object" && !Array.isArray(row.target_payload)
        ? (row.target_payload as Record<string, unknown>)
        : {},
  };
  const preview = await previewCampaignAudience(svc, {
    type: campaign.type as CreateCampaignInput["type"],
    target_type: campaign.target_type,
    channel: campaign.channel as CampaignChannel,
    segment_region_code: str(row.segment_region_code),
    target_user_ids: selectedUserIds.length ? selectedUserIds : undefined,
  });
  const ensured = await ensureCampaignOccurrence(svc, {
    campaignId: input.campaignId,
    triggerType: "immediate",
    scheduledFor: null,
    idempotencyKey: `draft-send:${input.idempotencyKey}`.slice(0, 160),
    triggeredBy: input.adminUserId,
    campaign: campaign as Parameters<typeof ensureCampaignOccurrence>[1]["campaign"],
    audienceSnapshot: audiencePreviewToSnapshot(preview, new Date().toISOString()),
  });
  if (!ensured.ok) return { ok: false, error: ensured.error, status: 500 };
  if (campaign.target_type === "selected_users" && selectedUserIds.length) {
    await ensureCampaignTargetsForSelectedUsers(
      svc,
      input.campaignId,
      ensured.occurrence.id,
      selectedUserIds
    );
  }
  return { ok: true, occurrenceId: ensured.occurrence.id };
}

