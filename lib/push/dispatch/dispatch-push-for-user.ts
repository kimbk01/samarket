import { normalizeApnsEnvironment, rememberDeviceApnsEnvironment } from "@/lib/push/dispatch/apns-environment";
import type { NotificationSideEffectPayloadOut } from "@/lib/notifications/publish-notification-side-effect";
import {
  resolveWebPushDeliveryFromPreloadedPreferences,
  shouldSendWebPushForUser,
} from "@/lib/notifications/web-push-user-settings-gate";
import { sendApnsToTarget, sendVoipApnsToTarget } from "@/lib/push/dispatch/apns-sender";
import { deactivateFailedPushTarget } from "@/lib/push/dispatch/deactivate-failed-token";
import { sendFcmToTarget } from "@/lib/push/dispatch/fcm-sender";
import {
  insertNotificationDelivery,
  insertNotificationDeliveryDetailed,
  isPermanentPushFailureResponse,
  loadActivePushTargets,
  reclaimNotificationDeliveryForRetry,
} from "@/lib/push/dispatch/load-active-push-targets";
import {
  isCallPush,
  resolveCallPushKindForProviderPolicy,
  resolveCallPushProviderPolicy,
  resolveEventType,
  type DispatchDeliveryAudit,
  type DispatchPushOptions,
  type DispatchPushResult,
  type PushTarget,
  type SendPushResult,
} from "@/lib/push/dispatch/push-payload-types";
import { ensureNotificationSoundSsotHydratedForServer } from "@/lib/notifications/notification-sound-ssot-server-hydrate";
import { enrichPushPayloadWithSoundSsotMeta } from "@/lib/push/dispatch/push-sound-ssot-enrichment";
import {
  adminSilencedPushSoundMode,
  adminSilencedPushSoundModeV2,
  pushSoundModeFromMeta,
  resolvePushSoundMode,
  strongerPushSoundMode,
  withPushSoundMode,
  type PushSoundMode,
  type PushSoundModeV2,
} from "@/lib/push/dispatch/push-sound-mode";
import { isWebPushConfigured, sendWebPushToTarget } from "@/lib/push/dispatch/web-push-sender";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { resolvePushEnvironment } from "@/lib/push/push-environment";
import {
  loadMissedCallIosVoipSentAtByDevice,
  mapVoipSentToInstallDevice,
  missedCallIosHoldWaitMs,
  orderTargetsForMissedCallIosHold,
} from "@/lib/push/dispatch/missed-call-ios-hold";
import { evaluateNotificationDeliverySafety } from "@/lib/push/dispatch/notification-delivery-safety-gate";
import type { NotificationEventRow } from "@/lib/notifications/core/notification-event-schema";
import { applyLocalizedPushAlert } from "@/lib/push/dispatch/localized-push-alert";

export function isPushDispatchEnabled(): boolean {
  return process.env.PUSH_DISPATCH_ENABLED === "1" || process.env.WEB_PUSH_ENABLED === "1";
}

function isForceDispatch(opts?: DispatchPushOptions): boolean {
  return opts?.force_dispatch === true;
}

async function sendToTarget(
  target: PushTarget,
  out: NotificationSideEffectPayloadOut,
  opts?: DispatchPushOptions
): Promise<SendPushResult> {
  switch (target.push_provider) {
    case "web_push":
      return sendWebPushToTarget(target, out, opts);
    case "fcm":
      return sendFcmToTarget(target, out, opts);
    case "apns":
      return sendApnsToTarget(target, out, opts);
    case "voip_apns":
      return sendVoipApnsToTarget(target, out, opts);
    default:
      return { status: "skipped", provider_response: { reason: "unknown_provider" } };
  }
}

function shouldDeactivateTarget(result: SendPushResult, target: PushTarget): boolean {
  if (result.status !== "failed") return false;
  const resp = result.provider_response;
  if (resp && resp.gone === true) return true;
  const msg = String(result.error_message ?? "").toLowerCase();
  if (msg.includes("subscription_gone") || msg.includes("not_registered") || msg.includes("invalid_registration")) {
    return true;
  }
  if (target.push_provider === "fcm" && resp && resp.invalid_token === true) return true;
  if ((target.push_provider === "apns" || target.push_provider === "voip_apns") && resp && resp.bad_device_token === true) {
    return true;
  }
  return false;
}

function deviceIdForDelivery(target: PushTarget): string | null {
  return target.source === "user_devices" ? target.id : null;
}

function tokenPrefix(target: PushTarget): string | null {
  const token = String(target.push_token ?? "").trim();
  if (!token) return null;
  return `${token.slice(0, 8)}...${token.slice(-4)}`;
}

function callIdFromOutput(out: NotificationSideEffectPayloadOut): string | null {
  const meta = out.meta && typeof out.meta === "object" ? (out.meta as Record<string, unknown>) : null;
  const raw = meta?.session_id ?? meta?.sessionId ?? meta?.callId ?? null;
  const value = typeof raw === "string" ? raw.trim() : "";
  return value || null;
}

function baseDeliveryDiagnostics(target: PushTarget, out: NotificationSideEffectPayloadOut, opts?: DispatchPushOptions) {
  const callId = callIdFromOutput(out);
  const callPush = opts?.call_push_kind ?? null;
  return {
    target_source: target.source,
    push_provider: target.push_provider,
    tokenPrefix: tokenPrefix(target),
    ...(opts?.notification_event_id
      ? { notificationEventId: opts.notification_event_id }
      : {}),
    ...(callId ? { callId } : {}),
    ...(callPush
      ? {
          payloadType: callPush,
          priority: callPush === "incoming_call" ? "high" : undefined,
          ttlMs: callPush === "incoming_call" ? 60_000 : undefined,
        }
      : {}),
  };
}

function scheduleMissingNativeAckDiagnostic(args: {
  svc: NonNullable<ReturnType<typeof tryCreateSupabaseServiceClient>>;
  deliveryId: string;
  callId: string;
  recipientUserId: string;
  sentAt: string;
  tokenPrefix: string | null;
}): void {
  const timer = setTimeout(async () => {
    const { data } = await args.svc
      .from("notification_deliveries")
      .select("provider_response")
      .eq("id", args.deliveryId)
      .maybeSingle();
    const existing =
      data?.provider_response && typeof data.provider_response === "object"
        ? (data.provider_response as Record<string, unknown>)
        : {};
    if (existing.nativeAck) return;
    await args.svc
      .from("notification_deliveries")
      .update({
        provider_response: {
          ...existing,
          diagnostic: "push_delivery_diagnostic_missing_device_ack",
          diagnosticLoggedAt: new Date().toISOString(),
          noAckAfterMs: 10_000,
          callId: args.callId,
          recipientUserId: args.recipientUserId,
          sentAt: args.sentAt,
          tokenPrefix: args.tokenPrefix,
        },
      })
      .eq("id", args.deliveryId);
    console.warn("[DIBAY_CALL_PUSH] push_delivery_diagnostic_missing_device_ack", {
      callId: args.callId,
      recipientUserId: args.recipientUserId,
      deliveryId: args.deliveryId,
    });
  }, 10_000);
  (timer as unknown as { unref?: () => void }).unref?.();
}

async function auditDelivery(
  svc: NonNullable<ReturnType<typeof tryCreateSupabaseServiceClient>>,
  audits: DispatchDeliveryAudit[],
  row: {
    user_id: string;
    device_id?: string | null;
    event_type: string;
    target_type?: string | null;
    target_id?: string | null;
    status: DispatchDeliveryAudit["status"];
    provider_response?: Record<string, unknown> | null;
    push_provider?: string | null;
    notification_event_id?: string | null;
    environment?: ReturnType<typeof resolvePushEnvironment>;
  }
): Promise<string | null> {
  const deliveryId = await insertNotificationDelivery(svc, row);
  audits.push({
    id: deliveryId,
    status: row.status,
    event_type: row.event_type,
    device_id: row.device_id ?? null,
    push_provider: row.push_provider ?? null,
    provider_response: row.provider_response ?? null,
  });
  if (!deliveryId) {
    console.error("[dispatchPushForUser] insertNotificationDelivery failed", {
      user_id: row.user_id,
      status: row.status,
      event_type: row.event_type,
    });
  }
  return deliveryId;
}

/**
 * Unified push dispatch — Web Push + FCM + APNS + VoIP.
 * All attempts logged to notification_deliveries when table exists.
 */
export async function dispatchPushForUser(
  out: NotificationSideEffectPayloadOut,
  opts?: DispatchPushOptions
): Promise<DispatchPushResult> {
  const force = isForceDispatch(opts);
  const audits: DispatchDeliveryAudit[] = [];
  const eventType = resolveEventType(out, opts);
  const logCtx = {
    user_id: out.user_id,
    force,
    event_type: eventType,
    target_type: opts?.target_type ?? null,
    call_push_kind: opts?.call_push_kind ?? null,
    target_id: opts?.target_id ?? null,
    notification_event_id: opts?.notification_event_id ?? null,
  };

  console.info("[dispatchPushForUser] start", logCtx);

  if (!isPushDispatchEnabled() && !force) {
    console.info("[dispatchPushForUser] skipped — dispatch gate off", logCtx);
    return { ok: true, targets_found: 0, deliveries: audits, skipped_reason: "dispatch_disabled" };
  }

  const svc = tryCreateSupabaseServiceClient();
  if (!svc) {
    console.error("[dispatchPushForUser] service client missing", logCtx);
    return { ok: false, targets_found: 0, deliveries: audits, skipped_reason: "server_misconfigured" };
  }

  await ensureNotificationSoundSsotHydratedForServer(svc);
  const enrichedOut = enrichPushPayloadWithSoundSsotMeta(out, opts);
  const callPush = isCallPush(enrichedOut, opts);
  const terminalDismiss =
    opts?.call_push_kind === "call_canceled" ||
    opts?.call_push_kind === "call_rejected" ||
    opts?.call_push_kind === "call_ended" ||
    opts?.call_push_kind === "call_answered_elsewhere" ||
    opts?.call_push_kind === "call_missed";

  /**
   * 2026-11-21 보내기 3단계 — 채팅 보내기 묶음 경로만 미리 읽은 값을 넘긴다(통화 푸시는 넘기지 않음 → 아래 기존 조회).
   * 판정 규칙은 같다: 행 없음 → 건너뜀 · 안전 확인 결과 · 설정 판정 · 대상 목록.
   */
  const preloaded = !callPush ? (opts?.preloaded_chat_facts ?? null) : null;

  if (!callPush && opts?.notification_event_id) {
    const { data: eventRow, error: eventError } = preloaded
      ? { data: preloaded.eventRow, error: null }
      : await svc
          .from("notification_events")
          .select("*")
          .eq("id", opts.notification_event_id)
          .eq("user_id", out.user_id)
          .maybeSingle();
    if (eventError || !eventRow) {
      await auditDelivery(svc, audits, {
        user_id: out.user_id,
        event_type: eventType,
        target_type: opts?.target_type ?? null,
        target_id: opts?.target_id ?? null,
        status: "skipped",
        provider_response: { reason: "notification_event_not_found" },
        notification_event_id: opts.notification_event_id,
        environment: resolvePushEnvironment(),
      });
      return {
        ok: true,
        targets_found: 0,
        deliveries: audits,
        skipped_reason: "notification_event_not_found",
      };
    }
    const safety = preloaded
      ? preloaded.safety
      : await evaluateNotificationDeliverySafety(svc, eventRow as NotificationEventRow);
    if (!safety.allow) {
      await auditDelivery(svc, audits, {
        user_id: out.user_id,
        event_type: eventType,
        target_type: opts?.target_type ?? null,
        target_id: opts?.target_id ?? null,
        status: "skipped",
        provider_response: { reason: safety.reason },
        notification_event_id: opts.notification_event_id,
        environment: resolvePushEnvironment(),
      });
      return {
        ok: true,
        targets_found: 0,
        deliveries: audits,
        skipped_reason: safety.reason,
      };
    }
  }

  // D-Q3: 일반 알림만 알림음·진동 끔을 싣는다. 통화 푸시 payload 는 바꾸지 않는다.
  let pushSoundMode: PushSoundMode | null = null;
  if (!opts?.skip_settings_gate && !terminalDismiss) {
    // CD-1: outer safety net — unexpected gate rejection must not fail-open to send.
    // Optional READ_FAILED is handled inside shouldSendWebPushForUser (returns false).
    // Mandatory READ_FAILED is preserved there (returns true) before this catch.
    const gateOptions = {
      onDecision: (decision: { playSound: boolean; vibrate: boolean }) => {
        if (!callPush) pushSoundMode = resolvePushSoundMode(decision);
      },
    };
    const allowed = preloaded
      ? (() => {
          // 2026-11-21 보내기 3단계 — 미리 읽은 설정으로 같은 판정. 예상 밖 오류는 아래 기존 경로와 같이 보내지 않음(CD-1).
          try {
            const decision = resolveWebPushDeliveryFromPreloadedPreferences(enrichedOut, preloaded.preferences);
            gateOptions.onDecision(decision);
            return decision.sendPush;
          } catch {
            return false;
          }
        })()
      : await shouldSendWebPushForUser(svc, enrichedOut.user_id, enrichedOut, gateOptions).catch(
      () => false
    );
    if (!allowed) {
      await auditDelivery(svc, audits, {
        user_id: out.user_id,
        event_type: eventType,
        target_type: opts?.target_type ?? null,
        target_id: opts?.target_id ?? null,
        status: "skipped",
        // Existing taxonomy — covers OFF prefs and preference authority failure.
        provider_response: { reason: "user_settings_gate" },
        notification_event_id: opts?.notification_event_id ?? null,
        environment: resolvePushEnvironment(),
      });
      console.info("[dispatchPushForUser] done — settings gate", { ...logCtx, deliveries: audits.length });
      return { ok: true, targets_found: 0, deliveries: audits };
    }
  }

  // 게이트를 먼저 거친 호출(skip_settings_gate · 관리자 캠페인·관리자 업무 알림)이 meta 로 넘긴 soundMode — 일반 알림만.
  if (!pushSoundMode && !callPush) pushSoundMode = pushSoundModeFromMeta(enrichedOut);
  // 3-1 (2026-12-03): 어드민 알림음 「소리 켜기」 끔 → 무음. 일반 알림만 — 통화 푸시 payload 는 바꾸지 않는다.
  // 3-2: 어드민 끔으로만 무음이 됐으면 새 앱용 「소리 없음·진동 있음」(soundModeV2)도 싣는다(회원 설정 무음·진동 끔이면 없음).
  let pushSoundModeV2: PushSoundModeV2 | null = null;
  if (!callPush) {
    const memberSoundMode = pushSoundMode;
    const adminSoundMode = adminSilencedPushSoundMode(enrichedOut);
    pushSoundMode = strongerPushSoundMode(memberSoundMode, adminSoundMode);
    pushSoundModeV2 = adminSilencedPushSoundModeV2(memberSoundMode, adminSoundMode);
  }

  const loadedTargets = preloaded
    ? preloaded.targets
    : await loadActivePushTargets(svc, out.user_id, {
        fcmMode: "multi_device_fcm",
        environment: opts?.push_environment,
      });
  const targetDeviceId = opts?.target_device_id?.trim() ?? "";
  const targets = targetDeviceId
    ? loadedTargets.filter(
        (target) =>
          target.id === targetDeviceId ||
          String(target.device_id ?? "").trim() === targetDeviceId
      )
    : loadedTargets;
  console.info("[dispatchPushForUser] targets loaded", {
    ...logCtx,
    targets_found: targets.length,
    fcmMode: "multi_device_fcm",
  });

  if (!targets.length) {
    await auditDelivery(svc, audits, {
      user_id: out.user_id,
      event_type: eventType,
      target_type: opts?.target_type ?? null,
      target_id: opts?.target_id ?? null,
      status: "skipped",
      provider_response: { reason: "no_active_targets" },
    });
    console.info("[dispatchPushForUser] done — no targets", { ...logCtx, deliveries: audits.length });
    return { ok: true, targets_found: 0, deliveries: audits };
  }

  const hasNativeCallTarget = targets.some(
    (t) => t.push_provider === "fcm" || t.push_provider === "voip_apns"
  );
  // A4: 통화 푸시는 voip_apns 를 먼저 보내 같은 iOS 설치의 일반 알림 생략·대체를 판정한다.
  const iosVoipDeviceIds = new Set(
    targets
      .filter((t) => t.push_provider === "voip_apns")
      .map((t) => String(t.device_id ?? "").trim())
      .filter(Boolean)
  );
  const iosVoipSentDeviceIds = new Set<string>();
  const callOrderedTargets = callPush
    ? [
        ...targets.filter((t) => t.push_provider === "voip_apns"),
        ...targets.filter((t) => t.push_provider !== "voip_apns"),
      ]
    : targets;
  /**
   * D-2: 부재중 일반 APNs 는 이번 세션 VoIP 를 받은 iPhone 의 수신 화면(벨 30초)이 닫힌 뒤 도착하게 늦춘다.
   * 보류 기기는 맨 뒤로 보내 다른 기기(Android·웹)는 기다리지 않는다.
   */
  const missedSessionId =
    resolveCallPushKindForProviderPolicy(enrichedOut, opts) === "missed_call"
      ? callIdFromOutput(enrichedOut) ?? opts?.target_id?.trim() ?? null
      : null;
  const missedIosVoipSentAt = missedSessionId
    ? mapVoipSentToInstallDevice(
        await loadMissedCallIosVoipSentAtByDevice(svc, { userId: out.user_id, sessionId: missedSessionId }),
        targets
      )
    : new Map<string, number>();
  const orderedTargets = orderTargetsForMissedCallIosHold(callOrderedTargets, missedIosVoipSentAt);
  // SRV-01 retry ledger (non-call event pushes only; call pushes keep the legacy path).
  let alreadySentCount = 0;
  let retryPendingCount = 0;

  for (const target of orderedTargets) {
    // SSOT: always gate voip_apns (even for non-call). Call web_push policy only when callPush.
    const callPushKind = resolveCallPushKindForProviderPolicy(enrichedOut, opts);
    if (target.push_provider === "voip_apns" || callPush) {
      const decision = resolveCallPushProviderPolicy({
        callPushKind,
        provider: target.push_provider,
        hasNativeCallTarget,
        targetDeviceId: target.device_id ?? null,
        voipTerminalExcludeDeviceIds: opts?.ios_voip_terminal_exclude_device_ids ?? null,
        iosVoipDeviceIds,
        iosVoipSentDeviceIds,
      });

      // VoIP(PushKit) 결정은 유령 재전화 회귀 추적을 위해 항상 관측한다(raw token 미기록).
      if (target.push_provider === "voip_apns") {
        console.info(
          decision.allow
            ? "[DIBAY_CALL_PUSH] call_push_provider_allowed"
            : "[DIBAY_CALL_PUSH] call_push_provider_skipped",
          {
            kind: callPushKind,
            provider: "voip_apns",
            ...(decision.reason ? { reason: decision.reason } : {}),
            sessionId: callIdFromOutput(enrichedOut),
            recipientUserId: out.user_id,
            targetId: tokenPrefix(target),
          }
        );
      }

      if (!decision.allow) {
        await auditDelivery(svc, audits, {
          user_id: out.user_id,
          device_id: deviceIdForDelivery(target),
          event_type: eventType,
          target_type: opts?.target_type ?? null,
          target_id: opts?.target_id ?? null,
          status: "skipped",
          provider_response: { reason: decision.reason ?? "call_push_provider_disallowed" },
          push_provider: target.push_provider,
        });
        continue;
      }
    }

    const insertResult = await insertNotificationDeliveryDetailed(svc, {
      user_id: out.user_id,
      device_id: deviceIdForDelivery(target),
      event_type: eventType,
      target_type: opts?.target_type ?? null,
      target_id: opts?.target_id ?? null,
      status: "pending",
      provider_response: baseDeliveryDiagnostics(target, enrichedOut, opts),
      notification_event_id: opts?.notification_event_id ?? null,
      environment: target.environment ?? resolvePushEnvironment(),
    });
    let deliveryId: string | null = insertResult.kind === "inserted" ? insertResult.id : null;
    let deliveryAttempt: number | null = null;

    if (!deliveryId && opts?.notification_event_id) {
      const skipAudit = (reason: string) =>
        audits.push({
          id: null,
          status: "skipped",
          event_type: eventType,
          device_id: deviceIdForDelivery(target),
          push_provider: target.push_provider,
          provider_response: {
            ...baseDeliveryDiagnostics(target, enrichedOut, opts),
            reason,
          },
        });
      const deviceId = deviceIdForDelivery(target);
      if (callPush || !deviceId) {
        // Call pushes (incl. missed call) keep the pre-SRV-01 behaviour untouched.
        skipAudit("duplicate_delivery");
        continue;
      }
      if (insertResult.kind === "error") {
        // A DB hiccup is not a duplicate: do not send untracked, let the handoff retry.
        retryPendingCount += 1;
        skipAudit("delivery_insert_error");
        continue;
      }
      const reclaim = await reclaimNotificationDeliveryForRetry(svc, {
        notification_event_id: opts.notification_event_id,
        device_id: deviceId,
        provider_response: baseDeliveryDiagnostics(target, enrichedOut, opts),
      });
      if (reclaim.kind === "reclaimed") {
        deliveryId = reclaim.id;
        deliveryAttempt = reclaim.attempt;
        console.info("[dispatchPushForUser] delivery_retry_reclaimed", {
          ...logCtx,
          deliveryId,
          attempt: reclaim.attempt,
        });
      } else if (reclaim.kind === "already_sent") {
        alreadySentCount += 1;
        skipAudit("already_sent");
        continue;
      } else if (reclaim.kind === "in_flight") {
        retryPendingCount += 1;
        skipAudit("delivery_in_flight");
        continue;
      } else if (reclaim.kind === "permanent") {
        skipAudit("previous_permanent_failure");
        continue;
      } else if (reclaim.kind === "error") {
        retryPendingCount += 1;
        skipAudit("delivery_reclaim_error");
        continue;
      } else {
        skipAudit("duplicate_delivery");
        continue;
      }
    }

    if (target.push_provider === "apns" && missedIosVoipSentAt.size > 0) {
      const voipSentAt = missedIosVoipSentAt.get(String(target.device_id ?? "").trim());
      const waitMs = voipSentAt == null ? 0 : missedCallIosHoldWaitMs(voipSentAt, Date.now());
      if (waitMs > 0) {
        console.info("[DIBAY_CALL_PUSH] missed_call_ios_apns_hold", {
          sessionId: missedSessionId,
          recipientUserId: out.user_id,
          waitMs,
        });
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }
    }

    /** 2026-11-27 C2·C3 — 언어별 글자가 있으면 이 기기 앱 언어 글자로(제목·본문만, 이미 읽은 대상 행 값) */
    const targetOut = applyLocalizedPushAlert(
      withPushSoundMode(enrichedOut, pushSoundMode, pushSoundModeV2),
      target,
      targets,
      opts?.localized_alert
    );
    const result = await sendToTarget(target, targetOut, opts);
    if (target.push_provider === "voip_apns" && result.status === "sent") {
      const voipDeviceId = String(target.device_id ?? "").trim();
      if (voipDeviceId) iosVoipSentDeviceIds.add(voipDeviceId);
    }

    const providerResponse = {
      ...baseDeliveryDiagnostics(target, enrichedOut, opts),
      ...(result.provider_response ?? {}),
      ...(result.error_message ? { error: result.error_message } : {}),
      ...(deliveryAttempt ? { delivery_attempt: deliveryAttempt } : {}),
      ...(pushSoundMode ? { push_sound_mode: pushSoundMode } : {}),
      ...(pushSoundModeV2 ? { push_sound_mode_v2: pushSoundModeV2 } : {}),
    };

    if (deliveryId) {
      const { error: updateErr } = await svc
        .from("notification_deliveries")
        .update({
          status: result.status,
          provider_response: providerResponse,
        })
        .eq("id", deliveryId);
      if (updateErr) {
        console.error("[dispatchPushForUser] delivery update failed", {
          deliveryId,
          status: result.status,
          message: updateErr.message,
        });
      }
    } else {
      await auditDelivery(svc, audits, {
        user_id: out.user_id,
        device_id: deviceIdForDelivery(target),
        event_type: eventType,
        target_type: opts?.target_type ?? null,
        target_id: opts?.target_id ?? null,
        status: result.status,
        provider_response: providerResponse,
        push_provider: target.push_provider,
      });
      continue;
    }

    audits.push({
      id: deliveryId,
      status: result.status,
      event_type: eventType,
      device_id: deviceIdForDelivery(target),
      push_provider: target.push_provider,
      provider_response: providerResponse,
    });

    const responseCallId =
      typeof providerResponse.callId === "string" ? providerResponse.callId : callIdFromOutput(enrichedOut);
    if (
      result.status === "sent" &&
      target.push_provider === "fcm" &&
      opts?.call_push_kind === "incoming_call" &&
      responseCallId
    ) {
      scheduleMissingNativeAckDiagnostic({
        svc,
        deliveryId,
        callId: responseCallId,
        recipientUserId: out.user_id,
        sentAt: new Date().toISOString(),
        tokenPrefix: tokenPrefix(target),
      });
    }

    // PUSH-02 — learn the token's APNs environment once (reported, or proven by the host that
    // accepted it) so the next alert goes straight to the right host. Alert only; VoIP unchanged.
    const provenApnsEnv = normalizeApnsEnvironment(result.provider_response?.apns_environment);
    if (
      result.status === "sent" &&
      target.push_provider === "apns" &&
      target.source === "user_devices" &&
      provenApnsEnv &&
      provenApnsEnv !== target.apns_environment
    ) {
      await rememberDeviceApnsEnvironment(svc, target.id, provenApnsEnv);
    }

    if (shouldDeactivateTarget(result, target)) {
      const reason = result.provider_response?.gone === true ? "gone" : "failed";
      await deactivateFailedPushTarget(svc, target, reason);
    }
    // WP-7 PUSH: 과거엔 web_push 가 어떤 실패든(일시적 500/네트워크/VAPID설정) 구독을
    // 비활성화해 건강한 구독이 영구 소실됐다. 진짜 종료(404/410=gone, subscription_gone)만
    // shouldDeactivateTarget 이 처리하고, 일시적 실패는 비활성화하지 않는다.
  }

  // NOTI-05: ok:true 는 "함수가 완료됨"일 뿐 전달 성공이 아니다. audits 로 실제 결과를 분류한다.
  const sentCount = audits.filter((a) => a.status === "sent").length;
  const failedAudits = audits.filter((a) => a.status === "failed");
  const allFailedPermanent =
    failedAudits.length > 0 &&
    failedAudits.every(
      (a) =>
        (a.provider_response as { bad_device_token?: boolean; gone?: boolean } | null)
          ?.bad_device_token === true ||
        (a.provider_response as { bad_device_token?: boolean; gone?: boolean } | null)?.gone === true
    );
  let outcome: "sent" | "noop" | "retryable" | "permanent";
  if (callPush || !opts?.notification_event_id) {
    // Legacy classification — call pushes and untracked pushes are unchanged.
    if (targets.length === 0) outcome = "noop";
    else if (sentCount > 0) outcome = "sent";
    else if (failedAudits.length === 0) outcome = "noop"; // skipped 만 존재
    else if (allFailedPermanent) outcome = "permanent";
    else outcome = "retryable";
  } else {
    // SRV-01: a device that failed transiently (or is still in flight) keeps the event retryable
    // even when another device succeeded; already-sent devices are never resent on retry.
    const retryableFailures = failedAudits.filter(
      (a) => !isPermanentPushFailureResponse(a.provider_response as Record<string, unknown> | null)
    ).length;
    if (targets.length === 0) outcome = "noop";
    else if (retryableFailures > 0 || retryPendingCount > 0) outcome = "retryable";
    else if (sentCount > 0 || alreadySentCount > 0) outcome = "sent";
    else if (failedAudits.length === 0) outcome = "noop";
    else outcome = "permanent";
  }

  console.info("[dispatchPushForUser] done", {
    ...logCtx,
    targets_found: targets.length,
    deliveries: audits.length,
    statuses: audits.map((d) => d.status),
    outcome,
  });

  return { ok: true, outcome, targets_found: targets.length, deliveries: audits };
}
