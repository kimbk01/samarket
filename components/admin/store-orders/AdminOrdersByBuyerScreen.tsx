"use client";

/**
 * 고객별 주문 (`/admin/stores/orders/by-buyer/{id}`) — DIPICK 어드민 감사 v2 주문-4.
 * 주문 목록(`AdminOrderOpsScreen screen="list"`)을 그 고객으로 고정하고, 제목에 고객 이름(「○○ 님 주문」)과 회원 상세 링크를 둔다.
 * 이름 = `GET /api/admin/store-orders/buyers/{id}` (회원 표만 읽음). 못 읽으면 짧은 id 로 표시한다.
 */
import { useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { formatAdminShortId } from "@/components/admin/ui/AdminTechId";
import { AdminOrderOpsScreen } from "@/components/admin/store-orders/AdminOrderOpsScreen";
import { adminBuyerMemberHref } from "@/lib/admin/store-orders/admin-store-order-buyers-contract";

export function AdminOrdersByBuyerScreen({ buyerUserId }: { buyerUserId: string }) {
  const { t } = useI18n();
  const [label, setLabel] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setLabel(null);
    fetch(`/api/admin/store-orders/buyers/${encodeURIComponent(buyerUserId)}`, { credentials: "include", cache: "no-store" })
      .then(async (res) => {
        const json = (await res.json().catch(() => null)) as { ok?: boolean; label?: string } | null;
        if (alive && res.ok && json?.ok && json.label) setLabel(json.label);
      })
      .catch(() => {
        /* 이름을 못 읽어도 목록은 그대로 — 짧은 id 로 표시 */
      });
    return () => {
      alive = false;
    };
  }, [buyerUserId]);

  const name = label || formatAdminShortId(buyerUserId);
  return (
    <AdminOrderOpsScreen
      screen="list"
      fixed={{ buyerUserId, label: name }}
      heading={{
        title: t("admin_dv2_orders_by_buyer_title", { name }),
        link: { href: adminBuyerMemberHref(buyerUserId), label: t("admin_dv2_orders_by_buyer_member_link") },
      }}
    />
  );
}
