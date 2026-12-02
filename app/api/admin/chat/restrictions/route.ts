import { NextRequest, NextResponse } from "next/server";
import { chatAdminReasonRequired, requireChatAdmin } from "@/lib/admin/chat-admin/chat-admin-guards";
import {
  CHAT_ADMIN_ACTION_REASON_MIN_LENGTH,
  isChatAdminReasonValid,
  normalizeChatAdminReason,
} from "@/lib/admin/chat-admin/chat-content-access-policy";
import { applyChatBan, type ChatBanSourceReport } from "@/lib/admin-community-messenger/admin-chat-ban";
import { CHAT_BAN_SANCTION_TYPE, isChatBanPeriod } from "@/lib/community-messenger/chat-ban/chat-ban-core";
import { formatAdminMemberLabel, loadAdminMemberIdentityMap } from "@/lib/admin-community/member-identity";
import { escapeAdminIlike, parseAdminListPage, sanitizeAdminListSearch } from "@/lib/admin/pagination/parse-admin-list-page";
import { isAdminUuid } from "@/lib/admin/chat-admin/admin-chat-list-url-state";
import { TELRING_ADMIN_ERROR_MESSAGE_KEYS } from "@/lib/admin/chat-admin/telring-admin-error-keys";
import { adminServerText } from "@/lib/i18n/admin-server-language";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SELECT =
  "id, user_id, sanction_type, start_at, end_at, reason, created_by, created_at, revoked_at, revoked_by, revoke_reason, source_report_id, source_report_kind";
const STATUSES = ["active", "ended", "revoked", "all"] as const;
const SOURCE_KINDS = ["messenger", "trade_chat", "trade_report"] as const;

/**
 * GET /api/admin/chat/restrictions — telRING 채팅 이용 제한 목록 (`sanctions.chat_ban`)
 * query: status=active|ended|revoked|all (기본 active) · q(닉네임 또는 회원 ID) · limit · offset
 */
export async function GET(req: NextRequest) {
  const admin = await requireChatAdmin();
  if (!admin.ok) return admin.response;
  const sb = admin.sb;
  const sp = req.nextUrl.searchParams;
  const status = (sp.get("status") ?? "active").trim();
  if (!(STATUSES as readonly string[]).includes(status)) {
    return NextResponse.json({ ok: false, error: "invalid_status" }, { status: 400 });
  }
  const { limit, offset } = parseAdminListPage(sp, { defaultLimit: 20, maxLimit: 100 });
  const q = sanitizeAdminListSearch(sp.get("q"));

  let userFilter: string[] | null = null;
  if (q) {
    if (isAdminUuid(q)) userFilter = [q.toLowerCase()];
    else {
      const { data: profiles } = await sb
        .from("profiles")
        .select("id")
        .or(`nickname.ilike.%${escapeAdminIlike(q)}%,username.ilike.%${escapeAdminIlike(q)}%`)
        .limit(200);
      userFilter = ((profiles ?? []) as Array<{ id: string }>).map((p) => p.id);
      if (userFilter.length === 0) return NextResponse.json({ ok: true, total: 0, limit, offset, rows: [] });
    }
  }
  const nowIso = new Date().toISOString();
  let query = sb
    .from("sanctions")
    .select(SELECT, { count: "exact" })
    .eq("sanction_type", CHAT_BAN_SANCTION_TYPE)
    .eq("scope", "platform");
  if (userFilter) query = query.in("user_id", userFilter);
  if (status === "active") query = query.is("revoked_at", null).or(`end_at.is.null,end_at.gt.${nowIso}`);
  else if (status === "ended") query = query.is("revoked_at", null).lte("end_at", nowIso);
  else if (status === "revoked") query = query.not("revoked_at", "is", null);
  const { data, error, count } = await query
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(offset, offset + limit - 1);
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  const rows = (data ?? []) as Record<string, unknown>[];
  const identities = await loadAdminMemberIdentityMap(
    sb,
    rows.flatMap((r) => [String(r.user_id ?? ""), String(r.created_by ?? ""), String(r.revoked_by ?? "")]).filter(Boolean)
  );
  const label = (uid: unknown) => (uid ? formatAdminMemberLabel(identities.get(String(uid)), "—") : null);
  const nowMs = Date.now();
  return NextResponse.json({
    ok: true,
    total: count ?? rows.length,
    limit,
    offset,
    rows: rows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id ?? ""),
      userLabel: label(r.user_id),
      startAt: r.start_at ?? r.created_at ?? null,
      endAt: r.end_at ?? null,
      reason: r.reason ?? "",
      createdByLabel: label(r.created_by),
      revokedAt: r.revoked_at ?? null,
      revokedByLabel: label(r.revoked_by),
      revokeReason: r.revoke_reason ?? null,
      sourceReportId: r.source_report_id ?? null,
      sourceReportKind: r.source_report_kind ?? null,
      state: r.revoked_at
        ? "revoked"
        : r.end_at && new Date(String(r.end_at)).getTime() <= nowMs
          ? "ended"
          : "active",
    })),
  });
}

/**
 * POST /api/admin/chat/restrictions — 채팅 이용 제한 적용 (시트 S9)
 * body: { userId, period: 1|3|7|30|"forever", reason(2자 이상), sourceReport?: { id, kind } }
 */
export async function POST(req: NextRequest) {
  const admin = await requireChatAdmin();
  if (!admin.ok) return admin.response;
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const userId = String(body.userId ?? "").trim().toLowerCase();
  if (!isAdminUuid(userId)) return NextResponse.json({ ok: false, error: "invalid_user_id" }, { status: 400 });
  const period = body.period;
  if (!isChatBanPeriod(period)) return NextResponse.json({ ok: false, error: "invalid_period" }, { status: 400 });
  const reason = normalizeChatAdminReason(body.reason);
  if (!isChatAdminReasonValid(reason, CHAT_ADMIN_ACTION_REASON_MIN_LENGTH)) {
    return chatAdminReasonRequired(CHAT_ADMIN_ACTION_REASON_MIN_LENGTH);
  }
  let sourceReport: ChatBanSourceReport | null = null;
  const src = body.sourceReport as { id?: unknown; kind?: unknown } | null | undefined;
  if (src && typeof src === "object") {
    const id = String(src.id ?? "").trim();
    const kind = String(src.kind ?? "");
    if (!isAdminUuid(id) || !(SOURCE_KINDS as readonly string[]).includes(kind)) {
      return NextResponse.json({ ok: false, error: "invalid_source_report" }, { status: 400 });
    }
    sourceReport = { id, kind: kind as ChatBanSourceReport["kind"] };
  }
  const r = await applyChatBan(admin.sb, req, {
    userId,
    period,
    reason,
    actorId: admin.actor.userId,
    sourceReport,
  });
  if (!r.ok) {
    const key = TELRING_ADMIN_ERROR_MESSAGE_KEYS[r.error];
    return NextResponse.json(
      { ok: false, error: r.error, ...(key ? { message: await adminServerText(key) } : {}) },
      { status: r.status }
    );
  }
  return NextResponse.json({ ok: true, id: r.id, endAt: r.endAt });
}
