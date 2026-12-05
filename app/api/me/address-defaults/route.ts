import { NextResponse } from "next/server";
import { getRouteUserId } from "@/lib/auth/get-route-user-id";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { listUserAddresses } from "@/lib/addresses/user-address-service";
import { addressDefaultsSnapshotFromAddressList } from "@/lib/addresses/address-defaults-snapshot";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** USER current address snapshot — current authority is `user_addresses.is_default_master`. */

export async function GET() {
  const userId = await getRouteUserId();
  if (!userId) {
    return NextResponse.json({ ok: false, error: "login_required" }, { status: 401 });
  }
  const sb = tryGetSupabaseForStores();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }
  try {
    // 주소는 있으나 대표 없음(「대표 지정 필요」) 판정 — 같은 목록에서 계산, 추가 요청 0 (계산은 저장 응답·첫 화면 사본과 같은 함수)
    const snapshot = addressDefaultsSnapshotFromAddressList(await listUserAddresses(sb, userId));
    return NextResponse.json({
      ok: true,
      defaults: snapshot.defaults,
      neighborhoodFromLife: null,
    });
  } catch (e) {
    console.error("[address-defaults]", e);
    return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
  }
}
