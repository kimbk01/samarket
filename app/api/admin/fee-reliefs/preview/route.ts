import { NextRequest, NextResponse } from "next/server";
import { isRouteAdmin } from "@/lib/auth/is-route-admin";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { FEE_RELIEF_ERROR_KEYS, validateFeeReliefDraft } from "@/lib/stores/fee-relief/fee-relief-contract";
import { previewFeeReliefDraft } from "@/lib/stores/fee-relief/fee-relief.server";
import { feeReliefHttpStatus, feeReliefPublicError, parseFeeReliefDraftBody } from "../fee-relief-route-helpers";
import { adminErrorResponse } from "@/lib/admin/admin-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 감면 만들기 미리보기 — 읽기 전용 (겹침 반영한 실제 적용 결과 · DB `admin_fee_relief_preview`) */
export async function POST(req: NextRequest) {
  // 화면(수수료 정책)과 같은 권한 — 메뉴 leaf·API 가드 계약(R9). 쓰기는 super_admin + 감사 기록.
  if (!(await isRouteAdmin())) {
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  }
  const sb = tryGetSupabaseForStores();
  if (!sb) return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_input" }, { status: 400 });
  }
  const draft = parseFeeReliefDraftBody(raw);
  if (!draft) return NextResponse.json({ ok: false, error: "invalid_input" }, { status: 400 });
  const invalid = validateFeeReliefDraft(draft);
  if (invalid) return NextResponse.json({ ok: false, error: invalid }, { status: feeReliefHttpStatus(invalid) });

  const res = await previewFeeReliefDraft(sb, draft);
  if (!res.ok) {
    if (!(res.error in FEE_RELIEF_ERROR_KEYS)) console.error("[admin fee-reliefs preview]", res.error);
    return adminErrorResponse(feeReliefPublicError(res.error), feeReliefHttpStatus(res.error));
  }
  return NextResponse.json({ ok: true, preview: res.value });
}
