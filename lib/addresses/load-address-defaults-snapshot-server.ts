import {
  addressDefaultsSnapshotFromAddressList,
  type AddressDefaultsSnapshot,
} from "@/lib/addresses/address-defaults-snapshot";
import { listUserAddresses } from "@/lib/addresses/user-address-service";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";

/**
 * RSC·서버 — `/api/me/address-defaults` 와 동일 스냅샷(마이페이지 첫 페인트용).
 * O12 (주소 감사 2026-12-06): 주소 개수(`activeCount`)까지 같은 계산으로 — 빠지면 「대표 지정 필요」 판정이 20초 동안 틀렸다.
 */
export async function loadAddressDefaultsSnapshotServer(
  userId: string
): Promise<AddressDefaultsSnapshot | null> {
  const uid = userId.trim();
  if (!uid) return null;
  const sb = tryGetSupabaseForStores();
  if (!sb) return null;
  try {
    return addressDefaultsSnapshotFromAddressList(await listUserAddresses(sb, uid));
  } catch {
    return null;
  }
}
