"use client";

/**
 * DIPICK › 수수료·정산 › 수수료 무료·감면 — 단독 화면 (DIPICK 어드민 감사 v2 §9 · Owner 「구현 승인」 2026-12-02).
 * 예전 「수수료 정책」 3번째 탭(`?tab=relief`)을 메뉴로 옮긴 것이다. 화면 내용·동작·API 는 `AdminFeeReliefTab` 그대로.
 * 업종·세부업종 선택지는 업종 분류 조회(`/api/admin/stores/taxonomy`, 전체 관리자 조회)에서 받는다.
 */
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { useAdminRouteAction } from "@/components/admin/access/use-admin-route-access";
import { AdminFeeReliefTab } from "@/components/admin/stores/fee-relief/AdminFeeReliefTab";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { StoreTaxonomyCategory, StoreTaxonomyTopic } from "@/lib/stores/store-taxonomy-types";

type TaxonomyResponse = {
  ok?: boolean;
  categories?: StoreTaxonomyCategory[];
  topics?: StoreTaxonomyTopic[];
};

export function AdminStoreFeeReliefsPage() {
  const { language } = useI18n();
  const writeAction = useAdminRouteAction("/admin/store-fee-reliefs");
  const searchParams = useSearchParams();
  const initialStatusFilter = searchParams?.get("status") === "active" ? "active" : "all";
  const [taxonomy, setTaxonomy] = useState<{ categories: StoreTaxonomyCategory[]; topics: StoreTaxonomyTopic[] } | null>(
    null
  );
  const [failed, setFailed] = useState<{ code: string; status?: number } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const res = await fetch("/api/admin/stores/taxonomy", { cache: "no-store" });
        const json = (await res.json().catch(() => null)) as TaxonomyResponse | null;
        if (!alive) return;
        if (!res.ok || !json?.ok) {
          setFailed({ code: String((json as { error?: string } | null)?.error ?? "load_failed"), status: res.status });
          return;
        }
        setFailed(null);
        setTaxonomy({ categories: json.categories ?? [], topics: json.topics ?? [] });
      } catch {
        if (alive) setFailed({ code: "network_error" });
      }
    })();
    return () => {
      alive = false;
    };
  }, [reloadKey]);

  const en = language === "en";

  return (
    <div className="space-y-4">
      <AdminPageHeader titleKey="admin_menu_store_fee_reliefs" descriptionKey="admin_dipick_v2_fee_reliefs_desc" />
      {failed ? (
        <AdminErrorState
          ko={!en}
          code={failed.code}
          httpStatus={failed.status}
          onRetry={() => {
            setFailed(null);
            setReloadKey((k) => k + 1);
          }}
        />
      ) : !taxonomy ? (
        <AdminLoadingState ko={!en} />
      ) : (
        <AdminFeeReliefTab
          canEdit={writeAction.allowed}
          initialStatusFilter={initialStatusFilter}
          categories={taxonomy.categories.map((c) => ({ id: c.id, name: en ? c.name_en || c.name : c.name }))}
          topics={taxonomy.topics.map((tp) => ({
            id: tp.id,
            categoryId: tp.store_category_id,
            name: en ? tp.name_en || tp.name : tp.name,
          }))}
        />
      )}
    </div>
  );
}
