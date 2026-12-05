"use client";

import { requireLoginAndReload } from "@/lib/auth/require-auth-action";
import Link from "next/link";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { CommunityPostAccessReason } from "@/lib/community/share/community-post-access";
import { philifeAppPaths } from "@/lib/philife/paths";
import { CM_CARD_CLASS, CM_CARD_PAD_CLASS } from "@/lib/community/community-ui-classes";
import { CommunityPostUnavailableHeader } from "@/components/community/post-detail/CommunityPostDetailHeader";

type Props = {
  reason: CommunityPostAccessReason;
  canonicalPath: string;
};

const MESSAGE_KEY: Record<
  Exclude<CommunityPostAccessReason, "ok">,
  "community_share_access_deleted" | "community_share_access_private" | "community_share_access_blocked" | "community_share_access_not_found" | "community_share_access_login"
> = {
  not_found: "community_share_access_not_found",
  deleted: "community_share_access_deleted",
  private: "community_share_access_private",
  blocked: "community_share_access_blocked",
  login_required: "community_share_access_login",
};

export function CommunityPostAccessScreen({ reason, canonicalPath }: Props) {
  const { t } = useI18n();
  if (reason === "ok") return null;

  const key = MESSAGE_KEY[reason];

  return (
    <div className="flex min-h-[50vh] items-center justify-center px-4 py-12">
      <CommunityPostUnavailableHeader />
      <div className={`mx-auto w-full max-w-md text-center ${CM_CARD_CLASS} ${CM_CARD_PAD_CLASS}`}>
        <p className="text-[16px] font-semibold text-[var(--cm-text)]">{t(key)}</p>
        {reason === "login_required" ? (
          <button
          type="button"
            className="mt-4 inline-flex min-h-11 items-center justify-center rounded-full bg-[var(--cm-primary)] px-6 text-[14px] font-semibold text-white"
          
          onClick={() => void requireLoginAndReload("post_view", canonicalPath)}
        >
            {t("community_share_access_login_cta")}
          </button>
        ) : (
          <Link
            href={philifeAppPaths.home}
            className="mt-4 inline-block text-[14px] font-semibold text-[var(--cm-primary)] underline"
          >
            {t("community_back_to_list")}
          </Link>
        )}
      </div>
    </div>
  );
}
