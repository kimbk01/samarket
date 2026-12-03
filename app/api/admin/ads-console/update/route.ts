import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { isAdsConsoleKind } from "@/lib/admin/ads-console/types";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import {
  adsFormCanonicalSpotKey,
  adsFormChangedFields,
  adsFormDiff,
  adsFormEditableFields,
  adsFormFieldsFor,
  adsFormSpotPreset,
  sanitizeAdsFormValues,
  type AdsFormIntent,
} from "@/lib/admin/ads-console/new-kinds";
import { dispatchAdsFormCreate, dispatchAdsFormEdit } from "@/lib/admin/ads-console/server/update-dispatch";
import { loadAdsFormSource } from "@/lib/admin/ads-console/server/update-load";
import { createAdsFormWriters } from "@/lib/admin/ads-console/server/update-writers";
import { loadAdsConsoleRow } from "@/lib/admin/ads-console/server/load-ads-console";
import { adsConsoleEditAllowed, adsConsoleMatrixInputOf } from "@/lib/admin/ads-console/action-matrix";
import { adsConsoleRowOutOfScope, adsPopupSurfacesInScope } from "@/lib/admin/ads-console/action-scope";
import { adsConsoleSpotDomainInScope, type AdsConsoleLockedDomain } from "@/lib/admin/ads-console/domain-lock";
import { adsOutOfScopeResponse, readAdsScopeFromRequest } from "@/lib/admin/ads-console/server/ads-scope-guard";
import { runWithAdminPermissionScope } from "@/lib/admin/access/admin-permission-scope-context";
import { isPlacementSpotKey, placementSpot } from "@/lib/admin/ads-console/placements/placement-registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ID_RE = /^[0-9A-Za-z_-]{1,80}$/;

/**
 * GET /api/admin/ads-console/update?kind=&id=&lang= — 광고 폼 처음 값 (수정 모드 · 복사).
 * 종류마다 기존 어드민 읽기 API 를 그대로 부르고 폼 값 + 판 번호 + 고칠 수 있는 칸을 준다 (설계 plan-v4 §6-3 · §5-1).
 */
export async function GET(req: NextRequest) {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return NextResponse.json({ ok: false, error: "service_unavailable" }, { status: 503 });
  const sp = req.nextUrl.searchParams;
  const kind = sp.get("kind");
  const id = (sp.get("id") ?? "").trim();
  if (!isAdsConsoleKind(kind) || !ID_RE.test(id)) return NextResponse.json({ ok: false, error: "invalid_input" }, { status: 400 });
  const lang = sp.get("lang") === "en" ? "en" : "ko";
  try {
    const loaded = await loadAdsFormSource({ req, sb }, kind, id, lang);
    if (!loaded.ok) return NextResponse.json({ ok: false, error: loaded.error }, { status: loaded.status });
    const s = loaded.source;
    return NextResponse.json({
      ok: true,
      formKind: s.formKind,
      preset: s.preset,
      advertiserClass: s.advertiserClass,
      values: s.values,
      revision: s.revision,
      fields: adsFormFieldsFor(s.formKind, s.preset),
      editable: adsFormEditableFields(s.formKind, s.advertiserClass, s.preset),
    });
  } catch (e) {
    console.error("[ads-console update GET]", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
  }
}

/**
 * POST /api/admin/ads-console/update — 광고 등록·수정 저장 하나 (설계 plan-v4 §6-3 · §6-5).
 * - 등록 `{ mode: "create", spot, values, intent: start|schedule|draft, reason?, lang }`
 * - 수정 `{ mode: "edit", kind, id, values, revision, reason, lang }` — 바뀐 칸은 서버가 다시 읽은 값과 비교해 정한다.
 * - `scope`(범위판 · 정보 공유) — 등록은 자리 도메인, 수정은 원장 행 도메인이 그 범위가 아니면 403 out_of_scope.
 * 저장은 종류마다 기존 만들기·수정 API 처리 함수(권한·규칙·감사 기록 그대로)를 부른다. 판이 다르면 409 stale_revision.
 * 감사: 성공(또는 초안만 남은 등록)이면 이 route 가 광고 폼 저장 1줄(`ads_console.create|edit` · 바뀐 칸 전→후 · 사유)을 남긴다.
 */
export async function POST(req: NextRequest) {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return NextResponse.json({ ok: false, error: "service_unavailable" }, { status: 503 });
  const body = (await req.clone().json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  const lang = body.lang === "en" ? "en" : "ko";
  // 범위판(정보 공유) — 등록 = 자리 도메인 · 수정 = 원장 한 건 행 도메인이 범위여야 한다 (5단계 D1)
  const scopeRead = readAdsScopeFromRequest(req, body);
  if (!scopeRead.ok) return scopeRead.response;
  const scope = scopeRead.scope;
  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";
  const values = sanitizeAdsFormValues(body.values);
  const nowIso = new Date().toISOString();
  const writers = createAdsFormWriters({ req, sb });

  try {
    if (body.mode === "create") {
      const preset = adsFormSpotPreset(typeof body.spot === "string" ? body.spot : null);
      const intent = body.intent;
      if (!preset || (intent !== "start" && intent !== "schedule" && intent !== "draft")) {
        return NextResponse.json({ ok: false, error: "invalid_input" }, { status: 400 });
      }
      if (scope && !adsFormSpotInScope(typeof body.spot === "string" ? body.spot : null, scope)) return adsOutOfScopeResponse();
      // 정보 공유 5단계 D7: 자리 범위 검사를 통과한 뒤에만 범위 문맥 — 기존 만들기 처리기의 권한 검사가 `community` 키를 인정
      const out = await runWithAdminPermissionScope(scope, () =>
        dispatchAdsFormCreate(
          { mode: "create", formKind: preset.formKind, preset, values, intent: intent as AdsFormIntent, reason, lang, nowIso },
          writers
        )
      );
      // 만들기 중간에 멈춘 경우(partialId)도 광고 행이 생겼으므로 남긴다
      const madeId = out.ok ? out.id : out.partialId;
      if (madeId) {
        await appendAdminRouteAudit(sb, req, {
          actorId: admin.userId,
          targetType: `ad:${out.ok ? out.kind : preset.formKind}`,
          targetId: madeId,
          action: out.ok ? "ads_console.create" : "ads_console.create_partial",
          after: { spot: body.spot, formKind: preset.formKind, intent, name: values.name.trim(), reason: reason || null },
        });
      }
      return NextResponse.json(out, { status: out.ok ? 200 : out.status });
    }

    if (body.mode === "edit") {
      const kind = body.kind;
      const id = typeof body.id === "string" ? body.id.trim() : "";
      const revision = typeof body.revision === "string" ? body.revision : "";
      if (!isAdsConsoleKind(kind) || !ID_RE.test(id)) return NextResponse.json({ ok: false, error: "invalid_input" }, { status: 400 });
      // 「수정」 버튼과 같은 판정 (A 의 판정 표 · DB 상태 값) — 수정 못 하는 상태면 409 + 이유
      const row = await loadAdsConsoleRow(sb, kind, id, lang);
      if (!row) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
      if (adsConsoleRowOutOfScope(row, scope)) return adsOutOfScopeResponse();
      const allowed = adsConsoleEditAllowed(adsConsoleMatrixInputOf(row));
      if (!allowed.ok) {
        return NextResponse.json({ ok: false, error: "action_not_allowed", reasonKey: allowed.reasonKey }, { status: 409 });
      }
      // 정보 공유 5단계 D7: 원장 행 범위 검사를 통과한 뒤에만 범위 문맥 (기존 수정 처리기의 권한 검사가 `community` 키를 인정)
      const loaded = await runWithAdminPermissionScope(scope, () => loadAdsFormSource({ req, sb }, kind, id, lang));
      if (!loaded.ok) return NextResponse.json({ ok: false, error: loaded.error }, { status: loaded.status });
      const s = loaded.source;
      const changed = adsFormChangedFields(s.values, values, adsFormFieldsFor(s.formKind, s.preset));
      // 정보 공유 5단계 D7 재감사 1: 범위판 수정이 노출 위치를 범위 밖(GLOBAL·거래 등)으로 바꾸지 못하게 — 저장 뒤 값으로 다시 판정
      if (
        scope &&
        (s.formKind === "popup" || s.formKind === "ptr") &&
        !adsPopupSurfacesInScope(changed.includes("surfaces") ? values.surfaces : s.values.surfaces, scope)
      ) {
        return adsOutOfScopeResponse();
      }
      const out = await runWithAdminPermissionScope(scope, () =>
        dispatchAdsFormEdit(
          { mode: "edit", source: s, expectedRevision: revision, values, changed, reason, lang, nowIso },
          writers
        )
      );
      if (out.ok) {
        const diff = adsFormDiff(s.values, values, changed);
        await appendAdminRouteAudit(sb, req, {
          actorId: admin.userId,
          targetType: `ad:${kind}`,
          targetId: id,
          action: "ads_console.edit",
          before: Object.fromEntries(diff.map((d) => [d.field, d.before])),
          after: { ...Object.fromEntries(diff.map((d) => [d.field, d.after])), reason: reason || null },
        });
      }
      return NextResponse.json(out, { status: out.ok ? 200 : out.status });
    }

    return NextResponse.json({ ok: false, error: "invalid_input" }, { status: 400 });
  } catch (e) {
    console.error("[ads-console update POST]", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, error: "save_failed" }, { status: 500 });
  }
}

/** 등록 자리가 범위 도메인 자리인지 — 자리 목록(`placement-registry`)의 도메인으로 판정 (범위판 등록 화면 `spotAllowed` 와 같은 규칙) */
function adsFormSpotInScope(spot: string | null, scope: AdsConsoleLockedDomain): boolean {
  const key = adsFormCanonicalSpotKey(spot);
  return key != null && isPlacementSpotKey(key) && adsConsoleSpotDomainInScope(placementSpot(key).domain, scope);
}
