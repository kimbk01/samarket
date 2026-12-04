"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { MapPin } from "lucide-react";
import { requireAuthAction } from "@/lib/auth/require-auth-action";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { buildDeliveryAddressesHrefFromPath } from "@/lib/addresses/mypage-addresses-return-to";
import type { DeliveryViewerGate } from "@/lib/stores/delivery-viewer-gate";
import { Sam } from "@/lib/ui/css-vars";

/**
 * 배달 열람 게이트 화면 (S-07·S-08) — 홈·업종·검색·매장 상세가 같은 컴포넌트를 쓴다.
 * 비회원과 「회원·주소 없음」은 같은 상황(배달 주소 없음)이라 **같은 패널**이고 버튼만 다르다
 * (Owner 2026-12-01 「배달은 주소 설정이 필요합니다의 내용과 로그인을 유도」).
 * - `login_required`  : 「배달 주소 설정이 필요합니다」 + 「로그인하고 주소 설정」 → 로그인 창(이유: 배달 주소) →
 *                       새 회원은 가입 마지막 단계에서 대표 주소 → 보던 배달 화면으로
 * - `address_required`: 같은 제목·본문 + 「주소 설정」 → 기존 주소 관리(`/mypage/addresses`)
 */
export function DeliveryViewerGatePanel({
  gate,
  className = "",
  pathOverride,
}: {
  gate: Exclude<DeliveryViewerGate, "ok">;
  className?: string;
  /**
   * 돌아올 주소 — 하단 탭 뼈대처럼 아직 주소가 바뀌기 전에 그릴 때 목적지(`/stores`)를 넘긴다
   * (그때 `usePathname()` 은 떠나는 화면 주소다).
   */
  pathOverride?: string;
}) {
  const { t } = useI18n();
  const currentPathname = usePathname() ?? "/stores";
  const pathname = pathOverride ?? currentPathname;
  const searchParams = useSearchParams();

  if (gate === "not_service_area") {
    /** 한국 주소 지원(2026-11-10) — 대표 주소가 한국: 배달 보류 안내 + 필리핀 주소로 바꾸기 */
    return (
      <div
        className={`rounded-ui-rect border border-sam-border bg-sam-surface px-5 py-8 text-center ${className}`.trim()}
        data-delivery-viewer-gate="not_service_area"
        role="status"
      >
        <div aria-hidden className="mx-auto mb-3 flex h-16 w-16 items-center justify-center rounded-full bg-sam-surface-muted text-[30px]">
          🇰🇷
        </div>
        <h2 className="sam-text-section-title text-sam-fg">{t("store_delivery_not_service_area_title")}</h2>
        <p className="mt-2 sam-text-body leading-relaxed text-sam-muted">{t("store_delivery_not_service_area_body")}</p>
        <Link
          href={buildDeliveryAddressesHrefFromPath(pathname, "")}
          prefetch={false}
          className={`${Sam.btn.primary} sam-press mt-5 inline-flex min-h-11 w-full max-w-xs items-center justify-center px-6`}
        >
          {t("store_delivery_not_service_area_cta")}
        </Link>
        <p className="mt-3 sam-text-helper text-sam-muted">{t("store_delivery_not_service_area_note")}</p>
      </div>
    );
  }

  const guest = gate === "login_required";
  const search = pathOverride != null ? "" : (searchParams?.toString() ?? "");
  const here = search ? `${pathname}?${search}` : pathname;

  return (
    <div
      className={`rounded-ui-rect border border-sam-border bg-sam-surface px-5 py-8 text-center ${className}`.trim()}
      data-delivery-viewer-gate={gate}
      role="status"
    >
      <div aria-hidden className="mx-auto mb-3 flex h-16 w-16 items-center justify-center rounded-full bg-sam-surface-muted text-sam-primary">
        <MapPin className="h-7 w-7" strokeWidth={2.2} />
      </div>
      <h2 className="sam-text-section-title text-sam-fg">{t("store_delivery_address_required_title")}</h2>
      <p className="mt-2 sam-text-body leading-relaxed text-sam-muted">{t("store_delivery_address_required_body")}</p>
      {guest ? (
        <>
          <p className="mt-1 sam-text-body leading-relaxed text-sam-muted">{t("store_delivery_guest_address_note")}</p>
          <button
            type="button"
            className={`${Sam.btn.primary} sam-press mt-5 inline-flex min-h-11 w-full max-w-xs items-center justify-center px-6`}
            data-delivery-guest-login-address=""
            onClick={() => void requireAuthAction("delivery_address", () => undefined, { next: here })}
          >
            {t("store_delivery_guest_login_address_cta")}
          </button>
        </>
      ) : (
        <Link
          href={buildDeliveryAddressesHrefFromPath(pathname, "")}
          prefetch={false}
          className={`${Sam.btn.primary} mt-5 inline-flex min-h-11 w-full max-w-xs items-center justify-center px-6`}
        >
          {t("store_delivery_address_required_cta")}
        </Link>
      )}
    </div>
  );
}
