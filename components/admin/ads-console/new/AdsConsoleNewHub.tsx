"use client";

/**
 * 광고·배너 › 광고 등록 (설계 plan.html v3 §4 「광고 등록」) — 운영 광고 등록 하나.
 * 종류를 고르면 `/admin/advertising/new/[kind]` 에서 기존 만들기 화면이 같은 머리·같은 단계 안내로 열린다.
 * 옛 링크 `?domain=community|trade|delivery|popup` 은 그 종류를 맨 앞에 미리 고른다.
 */
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import {
  ADS_NEW_KINDS,
  adsNewKindFromLegacyDomain,
  adsNewKindHref,
  type AdsNewKind,
} from "@/lib/admin/ads-console/c2/new-kinds";
import { C2_NEW_KIND_LABEL } from "@/lib/admin/ads-console/c2/labels";
import { AdsConsoleNewSteps } from "@/components/admin/ads-console/new/AdsConsoleNewSteps";

export function AdsConsoleNewHub() {
  return (
    <Suspense fallback={<AdsConsoleNewHubView selected={null} />}>
      <AdsConsoleNewHubWithQuery />
    </Suspense>
  );
}

function AdsConsoleNewHubWithQuery() {
  const sp = useSearchParams();
  return <AdsConsoleNewHubView selected={adsNewKindFromLegacyDomain(sp?.get("domain"))} />;
}

export function AdsConsoleNewHubView({ selected }: { selected: AdsNewKind | null }) {
  const { t } = useI18n();
  const kinds = selected ? [selected, ...ADS_NEW_KINDS.filter((k) => k !== selected)] : [...ADS_NEW_KINDS];
  return (
    <div className="space-y-4 p-4" data-ads-console-new-hub="1">
      <AdminPageHeader titleKey="ads_console_c2_new_title" descriptionKey="ads_console_c2_new_desc" />
      <AdsConsoleNewSteps />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" data-ads-console-new-kinds="1">
        {kinds.map((k) => (
          <AdminActionLink
            key={k}
            href={adsNewKindHref(k)}
            variant="secondary"
            aria-current={k === selected ? "true" : undefined}
            className={`!block h-auto min-h-[88px] px-4 py-3 text-left !whitespace-normal${k === selected ? " ring-2 ring-sam-primary" : ""}`}
            data-ads-console-new-kind={k}
          >
            <span className="block text-[16px] font-semibold text-sam-fg">{t(C2_NEW_KIND_LABEL[k].title)}</span>
            <span className="mt-1 block text-[13px] font-normal text-sam-muted">{t(C2_NEW_KIND_LABEL[k].body)}</span>
          </AdminActionLink>
        ))}
      </div>
    </div>
  );
}
