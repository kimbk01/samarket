import { NextResponse } from "next/server";
import { isRouteAdmin } from "@/lib/auth/is-route-admin";
import {
  resolveCommunityWriteEditorRollout,
  resolveEffectiveCommunityWriteEditorRollout,
} from "@/lib/philife/write-editor/write-editor-flag";
import { readAdminSettingShared } from "@/lib/admin-settings/admin-setting-shared-cache.server";
import { COMMUNITY_FEED_OPS_KEY } from "@/lib/community-feed/community-ops-settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 어드민 스위치 값 — 공유 캐시(저장 시 즉시 만료)라 보통 DB 호출 0. 실패하면 undefined = 예전 기본값 */
async function readAdminEditorRollout(): Promise<unknown> {
  try {
    const { data } = await readAdminSettingShared(COMMUNITY_FEED_OPS_KEY);
    const v = data?.value_json;
    return v && typeof v === "object" ? (v as { write_editor_rollout?: unknown }).write_editor_rollout : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 커뮤니티 글쓰기 새 편집기(WYSIWYG) 노출 판정.
 * - 어드민 스위치(피드·글쓰기 설정 › 편집기)가 기준 — `off` 모두 기존 · `admin` 관리자만 직접 켜기 · `on` 모두 새 편집기.
 * - env `COMMUNITY_WYSIWYG_EDITOR` 는 비상 차단(`off`)·강제 공개(`on`)로 어드민 값보다 우선 (정보 공유 6단계 F7,
 *   우선순위 `resolveEffectiveCommunityWriteEditorRollout`). env 가 `on`·`off` 면 설정을 읽지 않는다.
 */
export async function GET() {
  const env = process.env.COMMUNITY_WYSIWYG_EDITOR;
  const envRollout = resolveCommunityWriteEditorRollout(env);
  const rollout =
    envRollout === "on" || envRollout === "off"
      ? envRollout
      : resolveEffectiveCommunityWriteEditorRollout(env, await readAdminEditorRollout());
  const canOptIn = rollout === "admin" ? await isRouteAdmin() : false;
  return NextResponse.json(
    { ok: true, rollout, canOptIn },
    { headers: { "Cache-Control": "private, no-store" } }
  );
}
