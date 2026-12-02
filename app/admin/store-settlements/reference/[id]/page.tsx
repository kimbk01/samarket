import { redirect } from "next/navigation";
import { AdminAccessDeniedPanel } from "@/components/admin/AdminAccessDeniedPanel";
import { AdminSettlementReferenceMissing } from "@/components/admin/support/AdminSettlementReferenceMissing";
import { requireAdminPageAccess } from "@/lib/admin/access/require-admin-page-access";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import {
  lookupSettlementReference,
  settlementReferenceLedgerHref,
  supportSettlementReferenceHref,
} from "@/lib/support/support-settlement-reference-ledger";

/**
 * 정산-2 — 고객지원 「정산 참조」 → 그 건의 매장·주문으로 거른 수수료 원장 (읽기 전용 조회 후 이동).
 * 권한 = 수수료 내역·검토와 같은 접근표(`/admin/store-settlements` → business).
 */
export default async function AdminStoreSettlementReferencePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const access = await requireAdminPageAccess(supportSettlementReferenceHref(id));
  if (!access.ok) return <AdminAccessDeniedPanel backHref="/admin" />;

  const sb = tryGetSupabaseForStores();
  const found = sb ? await lookupSettlementReference(sb, id) : ({ ok: false, error: "lookup_failed" } as const);
  if (found.ok) redirect(settlementReferenceLedgerHref({ storeId: found.storeId, orderNo: found.orderNo }));

  return <AdminSettlementReferenceMissing referenceId={id} failed={found.error === "lookup_failed"} />;
}
