import { redirect } from "next/navigation";
import { CommunityPointChargesScopePage } from "@/components/admin/community/point-charges/CommunityPointChargesScopePage";

const PATH = "/admin/community/point-charges";

function first(v: string | string[] | undefined): string {
  return (Array.isArray(v) ? v[0] : v ?? "").trim();
}

/**
 * 정보 공유 › 포인트 › 충전 신청 (범위판 · 설계 v2 §5-2 · 시안 §4-10) — 광고 충전 승인으로 넘기지 않고 같은 부품을 이 주소에서 연다.
 * 회원 포인트로 고정: `charge` 가 point 가 아니면 지우고, 옛 문의 참조 `chargeId` 는 부품이 읽는 `requestId` 로 바꿔 같은 주소로 다시 연다.
 */
export default async function CommunityPointChargesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = (await searchParams) ?? {};
  const charge = first(sp.charge);
  const chargeId = first(sp.chargeId);
  if ((charge && charge !== "point") || chargeId) {
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) {
      if (k === "charge" || k === "chargeId" || k === "store_id") continue;
      const val = first(v);
      if (val) next.set(k, val);
    }
    if (chargeId && !next.get("requestId")) next.set("requestId", chargeId);
    const qs = next.toString();
    redirect(qs ? `${PATH}?${qs}` : PATH);
  }
  return <CommunityPointChargesScopePage />;
}
