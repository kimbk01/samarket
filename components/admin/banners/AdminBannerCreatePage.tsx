"use client";

import { myPageBannerLinkErrorMessage } from "@/lib/my/my-page-banner-destination";
import { dibayAlert } from "@/components/ui/dibay-overlay";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminCard } from "@/components/admin/AdminCard";
import { AdminBannerForm, type AdminBannerFormValues } from "./AdminBannerForm";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { adminOperatorErrorMessage } from "@/lib/admin/operator-ux/operator-labels";
import type { AdminBanner } from "@/lib/types/admin-banner";
import { myBannerCopyPrefill } from "@/lib/admin/ads-console/copy-prefill";
import { AdsCopyNotice, fetchAdsCopySource, useAdsCopyFrom } from "@/components/admin/ads-console/new/use-ads-copy-from";

export function AdminBannerCreatePage() {
  const router = useRouter();
  const { t, language } = useI18n();
  const ko = language !== "en";
  const [saving, setSaving] = useState(false);
  /** 광고 상세 「복사」(`?copyFrom=배너 id`) — 원본(기존 읽기 API)의 제목+「 복사본」·그림·연결 · 기간 비움 · 초안(폼 기본 상태) */
  const [copyInitial, setCopyInitial] = useState<Partial<AdminBannerFormValues> | null>(null);
  const copyState = useAdsCopyFrom<AdminBanner>(
    (id) => fetchAdsCopySource(`/api/admin/banners/${encodeURIComponent(id)}`, (j) => (j.banner as AdminBanner | undefined) ?? null),
    (b) => {
      const p = myBannerCopyPrefill(b, (n) => t("ads_console_copy_name_suffix", { name: n }));
      setCopyInitial({ ...p, placement: b.placement });
    }
  );

  const handleSubmit = async (values: AdminBannerFormValues) => {
    if (saving) return;
    const confirmed = await confirmAdminAction({
      level: adminActionLevel("save"),
      ko,
      title: t("admin_banners_register_banner"),
      description: t("admin_banners_shown_app_per_its_status"),
      confirmLabel: adminCta("save", ko),
    });
    if (!confirmed.ok) return;
    setSaving(true);
    try {
      const res = await fetch("/api/admin/banners", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: values.title,
          description: values.description,
          imageUrl: values.imageUrl,
          mobileImageUrl: values.mobileImageUrl,
          targetUrl: values.targetUrl,
          placement: values.placement,
          status: values.status,
          priority: values.priority,
          startAt: values.startAt,
          endAt: values.endAt,
          adminMemo: values.adminMemo,
        }),
      });
      const j = (await res.json()) as { ok?: boolean; banner?: { id?: string }; error?: string };
      if (!res.ok || !j.ok || !j.banner?.id) {
        await dibayAlert({
          title: j.error
            ? (myPageBannerLinkErrorMessage(j.error, ko) ?? adminOperatorErrorMessage(j.error, ko))
            : t("common_content_unavailable"),
        });
        return;
      }
      router.push("/admin/advertising/ads?group=my_banner");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <AdminPageHeader titleKey="admin_banners_page_create" backHref="/admin/advertising/ads?group=my_banner" />
      <AdsCopyNotice state={copyState} />
      <AdminCard titleKey="admin_banners_card_info">
        <AdminBannerForm
          key={copyInitial ? "copy" : "new"}
          initial={copyInitial}
          onSubmit={(v) => void handleSubmit(v)}
          submitLabel={saving ? t("common_loading") : t("admin_banners_submit_register")}
        />
      </AdminCard>
    </div>
  );
}
