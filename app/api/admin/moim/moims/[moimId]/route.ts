/**
 * /api/admin/moim/moims/[moimId] — 모임 상세 (설계 moim §8 「모임 상세」). 권한 키 `moim`.
 * GET  ?section=info(기본)|members|requests|posts|comments|schedules|album|chats|reports|sanctions|events|profile_history
 *      (+ limit · offset · userId(profile_history) · postId(comments) · open=1(reports — 처리 전만, R5 D15))
 * PATCH { patch: {name,intro,coverImageUrl,categoryId,topicLabel,capacity,joinMode,lguId,questions}, expectedUpdatedAt, reason }
 *      → moim_admin_update_info (낙관적 잠금 · 사유 필수) · 모임장에게 `moim_admin_info_updated` 알림
 *      lguId 는 동네 이름 사전(만들기와 같은 단일 정의)에 있어야 한다 — 없으면 400 moim_region_invalid (R5 D7)
 */
import { NextResponse, type NextRequest } from "next/server";
import { requireAdminPermissionInScope } from "@/lib/admin/require-admin-permission-in-scope";
import { MOIM_ADMIN_DETAIL_SECTIONS, pickEnum } from "@/lib/admin/moim/moim-admin-contract";
import { loadAdminMoimInfo, loadAdminMoimSection, parseMoimAdminPage } from "@/lib/admin/moim/moim-admin-queries.server";
import {
  moimAdminBad,
  moimAdminJson,
  moimAdminReadError,
  moimAdminReason,
  moimAdminRpcResponse,
  moimAdminUuid,
} from "@/lib/admin/moim/moim-admin-route.server";
import { moimAdminUpdateInfo, type MoimAdminInfoPatch } from "@/lib/moim/server/moim-rpc.server";
import { moimNotifyLink, moimPaths, notifyMoimAfterResponse, notifyMoimMany } from "@/lib/moim/server/moim-notify.server";
import { moimViewStateFromRpc } from "@/lib/moim/moim-view-rule";
import { addressRecordFromRegion, formatAddress } from "@/lib/addresses/address-format";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ moimId: string }> };

export async function GET(req: NextRequest, { params }: Ctx) {
  const gate = await requireAdminPermissionInScope("moim", "community");
  if (!gate.ok) return gate.response;
  const moimId = moimAdminUuid((await params).moimId);
  if (!moimId) return moimAdminBad("moim_not_found", 404);
  const sp = req.nextUrl.searchParams;
  const section = pickEnum(MOIM_ADMIN_DETAIL_SECTIONS, sp.get("section"), "info");
  if (section === "info") {
    const info = await loadAdminMoimInfo(gate.sb, moimId);
    if (!info.ok) return moimAdminReadError(info.error);
    return NextResponse.json({ ...info, viewer: { isSuperAdmin: gate.actor.isSuperAdmin } });
  }
  const res = await loadAdminMoimSection(gate.sb, moimId, section, parseMoimAdminPage(sp), {
    userId: moimAdminUuid(sp.get("userId")),
    postId: moimAdminUuid(sp.get("postId")),
    open: sp.get("open") === "1",
  });
  if (!res.ok) return moimAdminReadError(res.error);
  return NextResponse.json(res);
}

type PatchBody = {
  patch?: Record<string, unknown>;
  expectedUpdatedAt?: unknown;
  reason?: unknown;
};

function str(v: unknown, max: number): string | undefined {
  return typeof v === "string" ? v.slice(0, max) : undefined;
}

function toPatch(raw: Record<string, unknown>): MoimAdminInfoPatch | "moim_region_invalid" | null {
  const out: MoimAdminInfoPatch = {};
  if ("name" in raw) out.name = str(raw.name, 200) ?? "";
  if ("intro" in raw) out.intro = str(raw.intro, 5000) ?? "";
  if ("coverImageUrl" in raw) out.coverImageUrl = typeof raw.coverImageUrl === "string" && raw.coverImageUrl.trim() ? raw.coverImageUrl.trim().slice(0, 1000) : null;
  if ("categoryId" in raw) {
    const id = moimAdminUuid(raw.categoryId);
    if (!id) return null;
    out.categoryId = id;
  }
  if ("topicLabel" in raw) out.topicLabel = typeof raw.topicLabel === "string" ? raw.topicLabel.slice(0, 60) : null;
  if ("capacity" in raw) {
    if (raw.capacity === null || raw.capacity === "") out.capacity = null;
    else {
      const n = Math.floor(Number(raw.capacity));
      if (!Number.isFinite(n)) return null;
      out.capacity = n;
    }
  }
  if ("joinMode" in raw) {
    if (raw.joinMode !== "instant" && raw.joinMode !== "approval") return null;
    out.joinMode = raw.joinMode;
  }
  if ("lguId" in raw) {
    const lgu = (str(raw.lguId, 80) ?? "").trim();
    /** R5 D7: 동네 이름이 나오는 코드만 (SQL 은 형식만 마지막으로 본다) */
    if (!lgu || !formatAddress(addressRecordFromRegion({ cityLguId: lgu }), "public")) return "moim_region_invalid";
    out.lguId = lgu;
  }
  if ("questions" in raw) {
    if (!Array.isArray(raw.questions)) return null;
    out.questions = raw.questions.filter((q): q is string => typeof q === "string").map((q) => q.slice(0, 200)).slice(0, 5);
  }
  return out;
}

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const gate = await requireAdminPermissionInScope("moim", "community");
  if (!gate.ok) return gate.response;
  const moimId = moimAdminUuid((await params).moimId);
  if (!moimId) return moimAdminBad("moim_not_found", 404);
  const body = await moimAdminJson<PatchBody>(req);
  const reason = moimAdminReason(body?.reason);
  if (!reason) return moimAdminBad("moim_admin_reason_required");
  const expected = typeof body?.expectedUpdatedAt === "string" ? body.expectedUpdatedAt : "";
  if (!expected) return moimAdminBad("moim_conflict", 409);
  const patch = body?.patch && typeof body.patch === "object" ? toPatch(body.patch) : null;
  if (patch === "moim_region_invalid") return moimAdminBad("moim_region_invalid");
  if (!patch || Object.keys(patch).length === 0) return moimAdminBad();
  const result = await moimAdminUpdateInfo(gate.actor.userId, moimId, patch, expected, reason, gate.sb);
  /** R5 E4: 모임장이 열 수 없는 모임(열람 끝난 종료 모임 등)이면 보내지 않는다 */
  const linkUrl = result.ok ? moimNotifyLink(moimViewStateFromRpc(result), true, moimPaths.home(moimId), { result: false }) : null;
  if (result.ok && result.host_user_id && linkUrl) {
    const host = result.host_user_id;
    const ref = String(result.updated_at ?? Date.now());
    const name = result.name ?? "";
    notifyMoimAfterResponse(() =>
      notifyMoimMany(gate.sb, [host], {
        kind: "moim_admin_info_updated",
        moimId,
        linkUrl,
        dedupeRef: ref,
        vars: { moim: name },
      })
    );
  }
  return moimAdminRpcResponse(result);
}
