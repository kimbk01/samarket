"use client";

/**
 * 자리·순서 오른쪽 「앱에서 보이는 곳」 — 휴대폰 모양 안에 그 자리가 어디에 나오는지 그림으로 (광고 설계 v4 §6-7).
 * 실제 화면 캡처가 아니라 자리 위치 안내다. 첫 광고 그림이 있으면 그 칸에 넣는다.
 */
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { PlacementSpotKey } from "@/lib/admin/ads-console/placements/placement-registry";
import type { PlacementItemView } from "@/lib/admin/ads-console/placements/placement-model";

type Layout = "top_banner" | "middle_banner" | "feed_slot" | "post_top" | "store_card" | "popup" | "ptr" | "full" | "profile_banner";

const LAYOUT: Readonly<Record<PlacementSpotKey, Layout>> = {
  community_feed_all: "feed_slot",
  community_feed_topic: "feed_slot",
  community_boost: "post_top",
  trade_feed_home: "feed_slot",
  trade_feed_category: "feed_slot",
  trade_boost: "post_top",
  dipick_home_hero: "top_banner",
  dipick_home_middle: "middle_banner",
  dipick_category_top: "top_banner",
  dipick_search_top: "top_banner",
  dipick_sponsored: "store_card",
  app_popup: "popup",
  app_ptr: "ptr",
  app_intro: "full",
  app_home_banner: "top_banner",
  app_my_banner: "profile_banner",
  app_event_banner: "top_banner",
};

function AdBlock({ item, tall }: { item: PlacementItemView | null; tall?: boolean }) {
  const { t } = useI18n();
  return (
    <div
      className={`flex items-center justify-center overflow-hidden rounded-ui-rect border-2 border-sam-primary bg-sam-primary-soft text-[12px] font-semibold text-sam-primary ${
        tall ? "h-20" : "h-12"
      }`}
      data-placement-preview-ad="1"
    >
      {item?.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- 어드민 미리보기 썸네일
        <img src={item.imageUrl} alt="" className="h-full w-full object-cover" />
      ) : (
        <span>{item?.title ?? t("ads_v4_c_preview_empty")}</span>
      )}
    </div>
  );
}

function Filler({ label }: { label: string }) {
  return <div className="h-8 rounded-ui-rect bg-sam-surface-muted px-2 text-[12px] leading-8 text-sam-muted">{label}</div>;
}

export function PlacementPhonePreview({ spot, items }: { spot: PlacementSpotKey; items: readonly PlacementItemView[] }) {
  const { t } = useI18n();
  const layout = LAYOUT[spot];
  const first = items[0] ?? null;
  const post = t("ads_v4_c_preview_post");
  const store = t("ads_v4_c_preview_store");
  return (
    <figure className="w-full max-w-[240px]" data-placement-phone-preview={layout}>
      <figcaption className="mb-2 text-[13px] font-medium text-sam-fg">{t("ads_v4_c_preview_title")}</figcaption>
      <div className="relative flex h-[400px] flex-col gap-1.5 overflow-hidden rounded-ui-rect border-4 border-sam-fg/80 bg-sam-app p-2">
        {layout === "ptr" ? <AdBlock item={first} /> : null}
        {layout === "top_banner" ? <AdBlock item={first} tall /> : null}
        {layout === "profile_banner" ? (
          <>
            <Filler label={t("ads_v4_c_surface_MYPAGE")} />
            <AdBlock item={first} />
          </>
        ) : null}
        {layout === "post_top" ? <AdBlock item={first} /> : null}
        {layout === "full" ? (
          <div className="flex-1">
            <div className="h-full">
              <AdBlock item={first} tall />
            </div>
          </div>
        ) : null}
        {layout !== "full" ? (
          <>
            <Filler label={layout === "store_card" || layout === "middle_banner" ? `${store} 1` : `${post} 1`} />
            <Filler label={layout === "store_card" || layout === "middle_banner" ? `${store} 2` : `${post} 2`} />
            {layout === "middle_banner" ? <AdBlock item={first} /> : null}
            <Filler label={layout === "store_card" || layout === "middle_banner" ? `${store} 3` : `${post} 3`} />
            <Filler label={layout === "store_card" ? `${store} 4` : `${post} 4`} />
            {layout === "feed_slot" || layout === "store_card" ? <AdBlock item={first} /> : null}
            <Filler label="…" />
          </>
        ) : null}
        {layout === "popup" ? (
          <div className="absolute inset-0 flex items-center justify-center bg-black/40 p-4">
            <div className="w-full">
              <AdBlock item={first} tall />
            </div>
          </div>
        ) : null}
      </div>
    </figure>
  );
}
