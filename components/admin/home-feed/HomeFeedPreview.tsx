"use client";

import { useEffect, useMemo, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { buildHomeFeed } from "@/lib/home-feed/home-feed-utils";
import { SECTION_LABELS } from "@/lib/home-feed/home-feed-labels";
import type { FeedCandidate, HomeFeedPolicy } from "@/lib/types/home-feed";
import type { UserRegionContext } from "@/lib/exposure/exposure-score-utils";

/** 가상 회원 지역 — 후보 글 지역 값과 그대로 비교하는 데이터 값(화면 문구 아님 · 화면 이름은 키 `admin_s7_ops_preview_region_label`) */
const MOCK_PREVIEW_REGION: UserRegionContext = {
  region: "마닐라",
  city: "Malate",
  barangay: "Barangay 1",
};
import { formatAdminPhp } from "@/lib/admin/ui-standard/admin-format";


interface HomeFeedPreviewProps {
  policies: HomeFeedPolicy[];
}

export function HomeFeedPreview({ policies }: HomeFeedPreviewProps) {
  const { t } = useI18n();
  const [candidates, setCandidates] = useState<FeedCandidate[]>([]);

  useEffect(() => {
    void fetch("/api/admin/home-feed-policies/candidates", {
      cache: "no-store",
      credentials: "include",
    })
      .then((r) => r.json())
      .then((j: { ok?: boolean; candidates?: FeedCandidate[] }) => {
        setCandidates(j.ok && Array.isArray(j.candidates) ? j.candidates : []);
      })
      .catch(() => setCandidates([]));
  }, []);

  const sections = useMemo(
    () =>
      buildHomeFeed(policies, candidates, {
        userRegion: MOCK_PREVIEW_REGION,
        userRegionLabel: t("admin_s7_ops_preview_region_label"),
        writeLog: false,
      }),
    [policies, candidates, t]
  );

  const totalItems = sections.reduce((sum, s) => sum + s.items.length, 0);
  if (totalItems === 0) {
    return (
      <div className="rounded-ui-rect border border-sam-border bg-sam-surface py-12 text-center sam-text-body text-sam-muted">
        {t("admin_home_feed_preview_empty")}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {sections.map((section) => (
        <div key={section.sectionKey} className="rounded-ui-rect border border-sam-border bg-sam-surface p-4">
          <h3 className="mb-3 sam-text-body font-semibold text-sam-fg">
            {SECTION_LABELS[section.sectionKey]} ({section.items.length})
          </h3>
          <ul className="grid gap-2 sm:grid-cols-2">
            {section.items.map((item) => (
              <li
                key={item.id}
                className="flex gap-3 rounded border border-sam-border-soft p-2 sam-text-body-secondary"
              >
                {item.thumbnail ? (
                  <img src={item.thumbnail} alt="" className="h-12 w-12 rounded object-cover" />
                ) : (
                  <div className="h-12 w-12 rounded bg-sam-surface-muted" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-sam-fg">{item.title}</p>
                  <p className="text-sam-muted">
                    {formatAdminPhp(item.price)} · {item.reasonLabel}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
