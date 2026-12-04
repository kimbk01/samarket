import type { SupabaseClient } from "@supabase/supabase-js";
import { CAMPAIGN_ARCHIVABLE_STATUSES } from "@/lib/admin/notification-campaigns/campaign-status-machine";
import { internalErrorLogMessage } from "@/lib/security/internal-error-response";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type CampaignBulkResult = { id: string; ok: boolean; error?: string };

/**
 * 보낸 알림 일괄 보관·복원 (재감사 v2 §5-6) — DB 함수 `admin_notification_campaigns_bulk_archive` 1회.
 * - 판정: 건별 `evaluateCampaignAction("archive" | "unarchive")` 와 같은 규칙(보관됨이면 보관 불가 · 보관 가능 상태 = 앱 단일 정의
 *   CAMPAIGN_ARCHIVABLE_STATUSES 를 인자로) · 처리와 감사 기록(admin_notification_campaign_audit_logs)은 한 트랜잭션.
 * - 응답 오류 코드는 소문자 코드만(원문 DB 메시지는 서버 로그로만).
 */
export async function runCampaignBulkArchive(
  svc: SupabaseClient,
  input: { action: "archive" | "unarchive"; ids: readonly string[]; actorId: string; ip: string | null }
): Promise<CampaignBulkResult[]> {
  const valid = input.ids.filter((id) => UUID_RE.test(id));
  const byId = new Map<string, CampaignBulkResult>();
  if (valid.length > 0) {
    const { data, error } = await svc.rpc("admin_notification_campaigns_bulk_archive", {
      p_action: input.action,
      p_ids: valid,
      p_actor: input.actorId,
      p_ip: input.ip,
      p_archivable_statuses: [...CAMPAIGN_ARCHIVABLE_STATUSES],
    });
    if (error || !Array.isArray(data)) {
      if (error) {
        console.error("[campaign-bulk-archive]", "update_failed", internalErrorLogMessage(String(error.message ?? "")));
      }
      for (const id of valid) byId.set(id, { id, ok: false, error: "update_failed" });
    } else {
      for (const row of data as Array<{ id?: string; ok?: boolean; error?: string | null }>) {
        const id = String(row.id ?? "");
        if (!id) continue;
        const code = typeof row.error === "string" && /^[a-z][a-z0-9_]*$/.test(row.error) ? row.error : "update_failed";
        byId.set(id, row.ok === true ? { id, ok: true } : { id, ok: false, error: code });
      }
    }
  }
  return input.ids.map(
    (id) =>
      byId.get(id) ??
      (UUID_RE.test(id) ? { id, ok: false, error: "update_failed" } : { id, ok: false, error: "campaign_lookup_failed" })
  );
}
