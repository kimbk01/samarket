/**
 * POST /api/admin/chat/rooms/:id/action — 관리자 채팅방 조치 (chat_rooms 전용, product_chats id면 연결 room 조회)
 * Body: { action, reason } (`note` 호환 별칭) — R1-A: 권한 `chats` + 사유 2자 이상 + 상태 조건(409) + audit_logs
 */
import { adminAuditNote } from "@/lib/admin/audit/admin-audit-note";
import { NextRequest, NextResponse } from "next/server";
import { chatAdminReasonRequired, chatAdminStaleState, requireTradeChatRoomAdmin } from "@/lib/admin/chat-admin/chat-admin-guards";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import {
  CHAT_ADMIN_ACTION_REASON_MIN_LENGTH,
  isChatAdminReasonValid,
  normalizeChatAdminReason,
} from "@/lib/admin/chat-admin/chat-content-access-policy";
import { getSupabaseServer } from "@/lib/chat/supabase-server";
import { resolveChatRoomId } from "@/lib/admin-chats/resolve-chat-room-id";
import { resolveTradeMessengerRoomForAdmin } from "@/lib/admin-chats/trade-messenger-room";
import { runCmRoomActionCas } from "@/lib/admin-community-messenger/admin-chat-moderation-cas";
import { adminServerText } from "@/lib/i18n/admin-server-language";
import {
  MOIM_ROOM_READONLY_MANAGED_BY_MOIM,
  MOIM_ROOM_READONLY_MANAGED_BY_MOIM_MESSAGE_KEY,
} from "@/lib/admin-community-messenger/moim-room-admin-guard";
import { adminErrorResponse } from "@/lib/admin/admin-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type BodyAction =
  | "block_room"
  | "unblock_room"
  | "archive_room"
  | "unarchive_room"
  | "readonly_on"
  | "readonly_off"
  | "warn";

function mapActionToModeration(action: BodyAction): "warn" | "restrict_chat" | "lock_room" | "mute_room" {
  switch (action) {
    case "block_room":
      return "restrict_chat";
    case "unblock_room":
    case "unarchive_room":
    case "readonly_off":
      return "warn";
    case "archive_room":
      return "lock_room";
    case "readonly_on":
      return "mute_room";
    case "warn":
    default:
      return "warn";
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: paramId } = await params;
  // 재감사 v2 §4-4: O-2(관리자 전원)는 거래 방만 — 거래가 아닌 옛 방 조치는 chats 키
  const admin = await requireTradeChatRoomAdmin(paramId);
  if (!admin.ok) return admin.response;

  let sb: ReturnType<typeof getSupabaseServer>;
  try {
    sb = getSupabaseServer();
  } catch {
    return NextResponse.json({ ok: false, error: await adminServerText("admin_api_server_config_required") }, { status: 500 });
  }
  if (!paramId?.trim()) {
    return NextResponse.json({ ok: false, error: await adminServerText("admin_api_room_id_required") }, { status: 400 });
  }

  let body: { action?: string; note?: string; reason?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: await adminServerText("admin_api_json_body_short") }, { status: 400 });
  }
  const action = (body.action ?? "").trim() as BodyAction;
  const note = normalizeChatAdminReason(body.reason ?? body.note);

  const allowed: BodyAction[] = [
    "block_room",
    "unblock_room",
    "archive_room",
    "unarchive_room",
    "readonly_on",
    "readonly_off",
    "warn",
  ];
  if (!allowed.includes(action)) {
    return NextResponse.json({ ok: false, error: await adminServerText("admin_api_unsupported_action") }, { status: 400 });
  }
  if (!isChatAdminReasonValid(note, CHAT_ADMIN_ACTION_REASON_MIN_LENGTH)) {
    return chatAdminReasonRequired(CHAT_ADMIN_ACTION_REASON_MIN_LENGTH);
  }

  const sbAny = sb;

  /**
   * R1-B C-1: 조치는 사용자 앱이 쓰는 CM 방에 먼저 적용 (메신저 Admin 과 같은 CAS·감사 경로).
   * 레거시 `chat_rooms` 플래그는 이후 동기만 한다 (드리프트로 인한 레거시 409 는 무시).
   * CM 방이 없는 레거시 전용 기록은 읽기 전용 — 경고 기록 외 조치 불가.
   */
  const messenger = await resolveTradeMessengerRoomForAdmin(sbAny, paramId.trim()).catch(() => null);
  const messengerRoomId = messenger?.messengerRoomId ?? null;
  let messengerApplied = false;
  if (action !== "warn") {
    if (!messengerRoomId) {
      return NextResponse.json({ ok: false, error: "legacy_only_read_only" }, { status: 409 });
    }
    const cm = await runCmRoomActionCas(admin.sb, req, {
      roomId: messengerRoomId,
      adminUserId: admin.actor.userId,
      action,
      reason: note,
      source: `admin_trade_chat:${paramId.trim()}`,
    });
    if (!cm.ok) {
      /** 모임 방 읽기 전용 = 모임 어드민에서 (모임 R4 §5(c)) — 이 화면은 error 를 그대로 띄우므로 안내 문구 + code */
      if (cm.error === MOIM_ROOM_READONLY_MANAGED_BY_MOIM) {
        return NextResponse.json(
          {
            ok: false,
            error: await adminServerText(MOIM_ROOM_READONLY_MANAGED_BY_MOIM_MESSAGE_KEY),
            code: cm.error,
            messengerRoomId,
          },
          { status: cm.status }
        );
      }
      return NextResponse.json({ ok: false, error: cm.error, messengerRoomId }, { status: cm.status });
    }
    messengerApplied = true;
  }

  const roomId = await resolveChatRoomId(sbAny, paramId.trim());
  if (!roomId && messengerApplied) {
    return NextResponse.json({ ok: true, effectiveRoomId: null, messengerRoomId });
  }
  if (!roomId) {
    return NextResponse.json(
      { ok: false, error: await adminServerText("admin_api_chat_rooms_not_found") },
      { status: 404 }
    );
  }

  const adminId = admin.actor.userId;
  const now = new Date().toISOString();

  const db = sbAny as any;

  const insertModeration = async (reason?: string, modNote?: string) => {
    const modType = mapActionToModeration(action);
    await db.from("moderation_actions").insert({
      target_type: "room",
      target_id: roomId,
      action_type: modType,
      action_reason: reason ?? undefined,
      action_note: modNote ?? undefined,
      actor_admin_id: adminId,
    });
  };

  const insertEvent = async (eventType: string, metadata: Record<string, unknown> = {}) => {
    await db.from("chat_event_logs").insert({
      room_id: roomId,
      event_type: eventType,
      actor_admin_id: adminId,
      metadata: { ...metadata, admin_action: action, note: note || undefined },
    });
  };

  /** R1-A C-5: 상태 조건 갱신 — 기대 상태가 아니면 0행 → 409 (중복 클릭·동시 처리). */
  const CAS: Partial<Record<BodyAction, { column: "is_blocked" | "is_locked" | "is_readonly"; expect: boolean; patch: Record<string, unknown> }>> = {
    block_room: { column: "is_blocked", expect: false, patch: { is_blocked: true, blocked_by: adminId, blocked_at: now } },
    unblock_room: { column: "is_blocked", expect: true, patch: { is_blocked: false, blocked_by: null, blocked_at: null } },
    archive_room: { column: "is_locked", expect: false, patch: { is_locked: true, locked_by: adminId, locked_at: now } },
    unarchive_room: { column: "is_locked", expect: true, patch: { is_locked: false, locked_by: null, locked_at: null } },
    readonly_on: { column: "is_readonly", expect: false, patch: { is_readonly: true } },
    readonly_off: { column: "is_readonly", expect: true, patch: { is_readonly: false } },
  };

  let beforeFlags: Record<string, unknown> | null = null;
  try {
    const { data: beforeRow } = await db
      .from("chat_rooms")
      .select("is_blocked, is_locked, is_readonly")
      .eq("id", roomId)
      .maybeSingle();
    beforeFlags = (beforeRow as Record<string, unknown> | null) ?? null;

    const cas = CAS[action];
    if (cas) {
      let q = db.from("chat_rooms").update({ ...cas.patch, updated_at: now }).eq("id", roomId);
      // is_readonly 는 NULL 이 false 와 같은 의미 — 켜기 CAS 는 NULL 도 허용.
      q = cas.expect === false ? q.or(`${cas.column}.is.null,${cas.column}.eq.false`) : q.eq(cas.column, true);
      const { data: updated, error: updErr } = await q.select("id");
      if (updErr) throw new Error(updErr.message);
      if ((!updated || updated.length === 0) && !messengerApplied) return chatAdminStaleState(cas.column);
    }

    switch (action) {
      case "block_room":
        await insertEvent("room_blocked", { by: "admin" });
        await insertModeration(await adminAuditNote("admin_audit_note_room_blocked"), note);
        break;
      case "unblock_room":
        await insertEvent("room_unblocked", { by: "admin" });
        await insertModeration(undefined, await adminAuditNote("admin_audit_note_room_unblocked", { note }));
        break;
      case "archive_room":
        await insertEvent("room_locked", { reason: "admin_archive", note });
        await insertModeration(note, await adminAuditNote("admin_audit_note_room_archived"));
        break;
      case "unarchive_room":
        await insertEvent("room_unlocked", { by: "admin", note });
        await insertModeration(undefined, await adminAuditNote("admin_audit_note_room_unarchived", { note }));
        break;
      case "readonly_on":
        await insertEvent("room_locked", { reason: "readonly_on", note });
        await insertModeration(await adminAuditNote("admin_audit_note_room_readonly_on"), note);
        break;
      case "readonly_off":
        await insertEvent("room_unlocked", { reason: "readonly_off", note });
        await insertModeration(undefined, await adminAuditNote("admin_audit_note_room_readonly_off", { note }));
        break;
      case "warn":
        await insertModeration(note, await adminAuditNote("admin_audit_note_room_warned"));
        break;
      default:
        break;
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/is_readonly|column .* does not exist/i.test(msg)) {
      return NextResponse.json(
        {
          ok: false,
          error:
            await adminServerText("admin_api_chat_readonly_column_missing"),
        },
        { status: 500 }
      );
    }
    return adminErrorResponse("action_failed", 500, e);
  }

  await appendAdminRouteAudit(admin.sb, req, {
    actorId: adminId,
    targetType: "chat_room",
    targetId: roomId,
    action: `chat_room.${action}`,
    before: beforeFlags,
    after: { action, reason: note, ...(CAS[action]?.patch ?? {}), requestedId: paramId.trim() },
  });

  return NextResponse.json({ ok: true, effectiveRoomId: roomId, messengerRoomId });
}
