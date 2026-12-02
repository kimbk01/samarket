/**
 * POST /api/admin/moim/moims/[moimId]/lifecycle — 모임 종료·삭제·복구 (설계 moim §6 P15 · §8 · 정보 공유 설계 §5-4 「모임 목록·상세」).
 * body { action: "close"|"delete"|"restore", reason, expectedUpdatedAt? }
 *  - close (위험 L2, 정보 공유 4단계 C12): 권한 키 `moim` · 사유 필수 · expectedUpdatedAt 필수(다르면 409 moim_conflict) ·
 *    모임장 종료와 같은 상태 전이(DB `moim_admin_close`) · 멤버 전원 + 함께 취소된 일정 확정자에게 기존 `moim_closed` 알림(응답 뒤).
 *  - delete·restore (위험 L3): **최고관리자만** — 소프트 삭제(상태값만), 방은 보관(읽기 전용). 복구 = 종료 기록이 있으면 종료 상태로.
 */
import type { NextRequest } from "next/server";
import { requireSuperAdmin } from "@/lib/admin/require-admin-permission";
import { requireAdminPermissionInScope } from "@/lib/admin/require-admin-permission-in-scope";
import { moimAdminBad, moimAdminJson, moimAdminReason, moimAdminRpcResponse, moimAdminUuid } from "@/lib/admin/moim/moim-admin-route.server";
import { moimAdminClose, moimAdminDelete, moimAdminRestore } from "@/lib/moim/server/moim-rpc.server";
import { moimPaths, notifyMoimAfterResponse, notifyMoimClosedOrDeleted, notifyMoimMany } from "@/lib/moim/server/moim-notify.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ moimId: string }> };

type Body = { action?: unknown; reason?: unknown; expectedUpdatedAt?: unknown };

export async function POST(req: NextRequest, { params }: Ctx) {
  // 조치마다 권한이 다르다 — 종료 = `moim` 키(L2), 삭제·복구 = 최고관리자(L3). 본문은 권한 확인 전에 읽기만 한다.
  const body = await moimAdminJson<Body>(req);
  const gate = body?.action === "close" ? await requireAdminPermissionInScope("moim", "community") : await requireSuperAdmin();
  if (!gate.ok) return gate.response;
  const moimId = moimAdminUuid((await params).moimId);
  if (!moimId) return moimAdminBad("moim_not_found", 404);
  const reason = moimAdminReason(body?.reason);
  if (!reason) return moimAdminBad("moim_admin_reason_required");
  if (body?.action === "close") {
    const expected = typeof body.expectedUpdatedAt === "string" ? body.expectedUpdatedAt.trim() : "";
    if (!expected) return moimAdminBad();
    const r = await moimAdminClose(gate.actor.userId, moimId, reason, expected, gate.sb);
    /** 모임장 종료와 같은 알림(`moim_closed` 기본 문구 「{moim} 모임이 종료됐어요」) — 종료한 관리자는 빼고, 발송은 응답 뒤 */
    if (r.ok) notifyMoimAfterResponse(() => notifyMoimClosedOrDeleted(gate.sb, moimId, r, { kind: "closed", actorId: gate.actor.userId }));
    return moimAdminRpcResponse(r);
  }
  /** §8 「당사자에게 알린다」 (R2 N-04) — 삭제: 멤버 전원 + 취소된 일정 확정자 · 복구: 멤버 전원. 발송은 응답 뒤 */
  if (body?.action === "delete") {
    const r = await moimAdminDelete(gate.actor.userId, moimId, reason, gate.sb);
    if (r.ok) notifyMoimAfterResponse(() => notifyMoimClosedOrDeleted(gate.sb, moimId, r, { kind: "admin_deleted" }));
    return moimAdminRpcResponse(r);
  }
  if (body?.action === "restore") {
    const r = await moimAdminRestore(gate.actor.userId, moimId, reason, gate.sb);
    if (r.ok) {
      const to = r.notify_user_ids ?? [];
      const ref = `${moimId}:${Date.now()}`;
      notifyMoimAfterResponse(() =>
        notifyMoimMany(gate.sb, to, {
          kind: "moim_restored",
          /** 종료 기록이 있으면 종료 상태로 복구된다 — 「다시 열렸어요」가 아니라 「기록을 다시 볼 수 있어요」 (재감사 F3) */
          ...(r.status === "closed" ? { variant: "closed" } : {}),
          moimId,
          linkUrl: moimPaths.home(moimId),
          dedupeRef: ref,
          vars: { moim: r.name ?? "" },
        })
      );
    }
    return moimAdminRpcResponse(r);
  }
  return moimAdminBad();
}
