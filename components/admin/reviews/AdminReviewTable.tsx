"use client";

/**
 * 거래 후기 목록 표 — 재감사 v2 V-1·V-4·V-5 (시안 「거래 후기」).
 * 칸: 작성 · 글 · 쓴 사람 → 받은 사람 · 평가 · 태그·코멘트 · 상태(노출/관리자 숨김) · 조치(숨김/숨김 해제 · 글 · 채팅방).
 * 「채팅방」은 관리자 채팅방 상세(사용자 앱 메신저를 열지 않는다). 숨김·해제는 사유 + 확인 창(표준 조치 시트).
 */
import { useState } from "react";
import Link from "next/link";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { AdminReview } from "@/lib/types/admin-review";
import { formatAdminReviewSelectedTags } from "@/lib/admin-reviews/admin-review-utils";
import { adminReviewChatHref, adminReviewProductHref } from "@/lib/admin-reviews/admin-review-links";
import { REVIEW_PUBLIC_TYPE_KEYS } from "@/components/admin/i18n/admin-review-label-keys";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import {
  COMMUNITY_TD,
  CommunityActionSheet,
  CommunityTable,
  communitySheetFetch,
} from "@/components/admin/community/kit/CommunityAdminKit";
import { AdminActionButton, AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { AdminToneBadge } from "@/components/admin/ui/AdminToneBadge";

interface AdminReviewTableProps {
  reviews: AdminReview[];
  returnTo: string;
  onChanged: () => void;
}

export function AdminReviewTable({ reviews, returnTo, onChanged }: AdminReviewTableProps) {
  const { t } = useI18n();
  const [sheet, setSheet] = useState<{ review: AdminReview; action: "hide_review" | "restore_review" } | null>(null);

  return (
    <>
      <CommunityTable
        head={[
          t("admin_trade_v2_c_review_th_created"),
          t("admin_trade_v2_c_th_post"),
          t("admin_trade_v2_c_review_th_from_to"),
          t("admin_trade_v2_c_review_th_type"),
          t("admin_trade_v2_c_review_th_tags"),
          t("admin_trade_v2_c_th_status"),
          t("admin_trade_v2_c_th_actions"),
        ]}
      >
        {reviews.map((r) => {
          const hidden = r.reviewStatus === "hidden";
          const tags = formatAdminReviewSelectedTags(t, r);
          const comment = r.comment?.trim() ?? "";
          const tagLine = [tags !== "—" ? tags : "", comment, r.isAnonymousNegative ? t("admin_trade_v2_c_review_anon_negative") : ""]
            .filter(Boolean)
            .join(" · ");
          return (
            <tr key={r.id} className="border-b border-sam-border-soft hover:bg-sam-app/80">
              <td className={`${COMMUNITY_TD} whitespace-nowrap text-sam-muted`}>{formatAdminManilaDateTime(r.createdAt)}</td>
              <td className={`${COMMUNITY_TD} max-w-[200px]`}>
                <Link href={`/admin/reviews/${encodeURIComponent(r.id)}`} className="block truncate font-medium text-signature hover:underline" title={r.productTitle}>
                  {r.productTitle}
                </Link>
              </td>
              <td className={`${COMMUNITY_TD} max-w-[200px] truncate`} title={`${r.reviewerNickname} → ${r.targetNickname}`}>
                {r.reviewerNickname} → {r.targetNickname}
              </td>
              <td className={COMMUNITY_TD}>
                {t(REVIEW_PUBLIC_TYPE_KEYS[r.publicReviewType ?? "normal"] ?? "admin_review_public_normal")}
              </td>
              <td className={`${COMMUNITY_TD} max-w-[260px] truncate text-sam-muted`} title={tagLine}>
                {tagLine || "—"}
              </td>
              <td className={COMMUNITY_TD}>
                <AdminToneBadge tone={hidden ? "warning" : "success"}>
                  {t(hidden ? "admin_trade_v2_c_review_status_hidden" : "admin_trade_v2_c_review_status_visible")}
                </AdminToneBadge>
              </td>
              <td className={COMMUNITY_TD}>
                <div className="flex flex-wrap gap-1">
                  <AdminActionButton
                    variant={hidden ? "secondary" : "danger"}
                    size="sm"
                    onClick={() => setSheet({ review: r, action: hidden ? "restore_review" : "hide_review" })}
                  >
                    {t(hidden ? "admin_trade_v2_c_review_action_unhide" : "admin_trade_v2_c_review_action_hide")}
                  </AdminActionButton>
                  <AdminActionLink href={adminReviewProductHref(r, returnTo)} size="sm" variant="secondary">
                    {t("admin_trade_v2_c_review_action_post")}
                  </AdminActionLink>
                  {r.transactionId ? (
                    <AdminActionLink href={adminReviewChatHref(r, returnTo)} size="sm" variant="secondary">
                      {t("admin_trade_v2_c_action_chat")}
                    </AdminActionLink>
                  ) : null}
                </div>
              </td>
            </tr>
          );
        })}
      </CommunityTable>
      {sheet ? (
        <CommunityActionSheet
          title={t(sheet.action === "hide_review" ? "admin_trade_v2_c_review_action_hide" : "admin_trade_v2_c_review_action_unhide")}
          rows={[
            { label: t("admin_reviews_row_review"), value: sheet.review.comment || "—" },
            { label: t("admin_reviews_row_target_member"), value: sheet.review.targetNickname || "—" },
          ]}
          reason={{ minLength: 2, placeholder: t("admin_reviews_reason_placeholder") }}
          destructive={sheet.action === "hide_review"}
          confirmLabel={t(sheet.action === "hide_review" ? "admin_trade_v2_c_review_action_hide" : "admin_trade_v2_c_review_action_unhide")}
          onSubmit={(reason) =>
            communitySheetFetch(`/api/admin/transaction-reviews/${encodeURIComponent(sheet.review.id)}/action`, {
              method: "POST",
              credentials: "include",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action: sheet.action, note: reason }),
            })
          }
          onClose={() => setSheet(null)}
          onSettled={() => {
            setSheet(null);
            onChanged();
          }}
        />
      ) : null}
    </>
  );
}
