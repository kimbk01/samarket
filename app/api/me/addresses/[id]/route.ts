import { NextRequest, NextResponse } from "next/server";
import { tagSupabaseCallRequest } from "@/lib/perf/supabase-call-counter";
import { getRouteUserId } from "@/lib/auth/get-route-user-id";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import type { UserAddressWritePayload } from "@/lib/addresses/user-address-types";
import { deleteUserAddressWithList, updateUserAddressWithList } from "@/lib/addresses/user-address-service";
import { normalizeOptionalPhMobileDb } from "@/lib/utils/ph-mobile";
import { parseUserAddressWritePayload } from "@/lib/addresses/address-api-validation";
import { toPublicUserAddressApiError } from "@/lib/addresses/user-address-api-error-i18n";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  /** 요청 예산 `/api/me/addresses/[id]@patch` (O11) */
  tagSupabaseCallRequest("patch");
  const userId = await getRouteUserId();
  if (!userId) {
    return NextResponse.json({ ok: false, error: "login_required" }, { status: 401 });
  }
  const { id } = await context.params;
  if (!id?.trim()) {
    return NextResponse.json({ ok: false, error: "missing_id" }, { status: 400 });
  }
  const sb = tryGetSupabaseForStores();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const patch = parseUserAddressWritePayload(body, { partial: true }) as Partial<UserAddressWritePayload> | null;
  if (!patch || Object.keys(patch).length === 0) {
    return NextResponse.json({ ok: false, error: "empty_patch" }, { status: 400 });
  }
  if (patch.phoneNumber !== undefined) {
    const ph = normalizeOptionalPhMobileDb(patch.phoneNumber ?? "");
    if (!ph.ok) {
      return NextResponse.json({ ok: false, error: ph.error }, { status: 400 });
    }
    patch.phoneNumber = ph.value;
  }
  try {
    const { address, addresses } = await updateUserAddressWithList(sb, userId, id.trim(), patch);
    /** O5: 쓰기 뒤 목록을 함께 — 화면이 목록·기본값을 다시 요청하지 않는다 */
    return NextResponse.json({ ok: true, address, addresses });
  } catch (e) {
    const msg = toPublicUserAddressApiError(
      e instanceof Error ? e.message : "address_update_failed",
      "address_update_failed",
    );
    return NextResponse.json({ ok: false, error: msg }, { status: 400 });
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  /** 요청 예산 `/api/me/addresses/[id]@delete` (O11) */
  tagSupabaseCallRequest("delete");
  const userId = await getRouteUserId();
  if (!userId) {
    return NextResponse.json({ ok: false, error: "login_required" }, { status: 401 });
  }
  const { id } = await context.params;
  if (!id?.trim()) {
    return NextResponse.json({ ok: false, error: "missing_id" }, { status: 400 });
  }
  const sb = tryGetSupabaseForStores();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }
  try {
    const { addresses } = await deleteUserAddressWithList(sb, userId, id.trim());
    return NextResponse.json({ ok: true, addresses });
  } catch (e) {
    const msg = toPublicUserAddressApiError(
      e instanceof Error ? e.message : "address_delete_failed",
      "address_delete_failed",
    );
    return NextResponse.json({ ok: false, error: msg }, { status: 400 });
  }
}
