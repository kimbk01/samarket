import { NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { LEGACY_CALL_SOUND_WRITE_CLOSED_BODY } from "@/lib/admin/notification-sounds/legacy-call-sound-write-closed";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 4단계: 옛 통화 소리 업로드(옛 표 URL 칸 쓰기) 닫음(410). 통화 소리 업로드는 어드민 SSOT
 * `/api/admin/notification-sound-ssot/upload` 하나. 관리자 확인은 그대로 먼저(비관리자에게 경로 존재를 알리지 않음).
 */
export async function POST() {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;
  return NextResponse.json(LEGACY_CALL_SOUND_WRITE_CLOSED_BODY, { status: 410 });
}
