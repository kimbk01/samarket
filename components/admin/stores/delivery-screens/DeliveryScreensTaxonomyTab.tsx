"use client";

/**
 * 5-F 업종 분류 탭 — 1차·2차 업종 관리. `/admin/stores/application-settings?menu=stores` 와 같은 컴포넌트·저장 API.
 */

import { useCallback, useState } from "react";
import { useAdminToast } from "@/components/admin/ui/AdminToastHost";
import { AdminConfigAuditHistoryPanel } from "@/components/admin/delivery/AdminConfigAuditHistoryPanel";
import { AdminStoreTaxonomyManager } from "@/components/admin/stores/AdminStoreTaxonomyManager";

export function DeliveryScreensTaxonomyTab() {
  const toast = useAdminToast();
  const [auditTick, setAuditTick] = useState(0);

  const showMessage = useCallback(
    (text: string) => {
      toast.success(text);
      setAuditTick((n) => n + 1);
    },
    [toast]
  );

  return (
    <div className="space-y-4" data-delivery-screens-tab="taxonomy">
      <AdminStoreTaxonomyManager onMessage={showMessage} />
      <section className="rounded-ui-rect border border-sam-border bg-white p-4">
        <AdminConfigAuditHistoryPanel scope="taxonomy" limit={20} refreshToken={auditTick} />
      </section>
    </div>
  );
}
