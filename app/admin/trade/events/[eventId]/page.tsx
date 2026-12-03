import { AdminPlatformEventEditorClient } from "@/components/admin/platform-events/AdminPlatformEventEditorClient";
import { getOptionalAdminUserIdCached } from "@/lib/admin/get-optional-admin-user-id-cached";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { platformEventScopeVerdict } from "@/lib/admin/ads-console/server/ads-scope-guard";

export const dynamic = "force-dynamic";

/**
 * 마켓 › 광고·홍보 › 이벤트 수정 — 공통 이벤트 수정(`/admin/platform-events/[eventId]`) 범위판 (설계 v2 §5-1).
 * 범위 검사 (독립 재감사 2026-12-02 · §5-1 「밖으로 나감 0」): 이벤트 원장에는 도메인 열이 없어 행만으로는 판정할 수 없다
 * (배포 `config.domain`·연결 팝업 노출 위치가 필요). 그래서 목록 범위판 `?domain=trade` 와 같은 서버 판정
 * 쓰기 API 와 같은 판정 `platformEventScopeVerdict`(실제 마켓 노출 신호 — 켜진 마켓 배너·노출 위치가 TRADE 뿐인 팝업 + 신호 없는 미게시 초안 — D7 재감사 2)을
 * 관리자 확인 뒤 서버에서 돌려, 밖이면 편집기 대신 안내만 보인다. (목록은 전체 노출 이벤트도 보이지만 여기서는 열지 않는다)
 * 판정을 못 하면(관리자 확인·DB 실패) 편집기를 열지 않는다(범위 밖으로 나가지 않게).
 */
export default async function AdminTradeEventEditPage({
  params,
}: {
  params: Promise<{ eventId: string }>;
}) {
  const { eventId } = await params;
  const id = String(eventId ?? "");
  const adminId = await getOptionalAdminUserIdCached();
  const sb = adminId ? tryCreateSupabaseServiceClient() : null;
  const scopeVerdict = sb ? await platformEventScopeVerdict(sb, id, "trade").catch(() => "unknown" as const) : "unknown";
  return <AdminPlatformEventEditorClient eventId={id} lockedDomain="trade" scopeVerdict={scopeVerdict} />;
}
