"use client";

import { Bike, ClipboardList, Handshake, Layers, Package } from "lucide-react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { FlagKR, FlagPH } from "@/components/home-hub/home-flags";
import { DIBAY_APP_ICON_180_PATH, dibayBrandAssetUrl } from "@/lib/brand/brand-asset-paths";
import type { HomeMyActivityKind } from "@/lib/home/home-first-fold-memory";

/**
 * 홈 첫 화면 대기 칸 — 하단 탭 뼈대(`HomeHubFirstFold`)와 홈 화면(`HomeScreen`·각 칸)의 대기 그림이 **같은 부품**을 쓴다
 * (전체 감사 `docs/audit/hub-entry-full-audit-2026-12-05.md` C6·H1). 실제 칸 클래스(`app/home-hub.css`) 그대로 쓰고,
 * 글자·사진 자리만 정지 회색(`.home-ph`)이다 — 깜빡임 애니메이션 없음.
 * 글자: 브랜드 로고·워드마크와 화면에 늘 같은 고정 이름표만 그린다(Owner 2026-12-05 권장안). 지어낸 문구는 없다.
 */

/** 머리줄 왼쪽 로고 + 워드마크 — 홈 화면과 뼈대가 같이 쓴다 */
export function HomeHeaderBrand() {
  return (
    <span className="flex shrink-0 items-center gap-1.5" aria-label="dibaY">
      {/* eslint-disable-next-line @next/next/no-img-element -- 정적 브랜드 아이콘 */}
      <img src={dibayBrandAssetUrl(DIBAY_APP_ICON_180_PATH)} alt="" width={28} height={28} className="h-7 w-7 rounded-[7px]" />
      <span className="text-[22px] font-extrabold tracking-[-0.03em] text-sam-primary">
        diba<span className="text-[#E0A800]">Y</span>
      </span>
    </span>
  );
}

/** 주소 글자 자리 — 회원 확인 중·주소 조회 중 (글자 칸과 같은 최소 너비) */
export function HomeAddressPendingBar() {
  return <span aria-hidden className="home-ph inline-block h-[14px] w-20 shrink-0" data-home-address-pending />;
}

/** ① 정보 띠 대기 — 환율(국기·제목 + 값 자리) │ 날씨(제목 + 값 자리). `HomeInfoStrip` 의 값 없는 그림과 같다 */
export function HomeInfoStripPending() {
  const { t } = useI18n();
  return (
    <section className="home-info" aria-busy="true">
      <span className="home-info-cell home-info-rate">
        <span className="home-info-head">
          <span className="home-info-flags" aria-hidden>
            <FlagPH className="home-info-flag" />
            <span className="home-info-swap">⇄</span>
            <FlagKR className="home-info-flag" />
          </span>
          <span className="home-info-title">{t("home_info_rate_title")}</span>
        </span>
        <span aria-hidden className="home-info-skel" />
      </span>
      <span className="home-info-cell home-info-weather">
        <span className="home-info-title home-info-title--weather">{t("home_info_weather_title")}</span>
        <span aria-hidden className="home-info-skel" />
      </span>
    </section>
  );
}

/**
 * ② 배너 대기 — 녹색 카드 바탕만(글자·사진 없음). 실제 배너도 고르기 전에는 같은 카드 바탕만 보인다(H3).
 * 카드 높이는 `.home-hero-card::before` 비율이라 실제 배너와 같다.
 */
export function HomeBannerPending() {
  return (
    <section className="home-hero" aria-hidden data-home-banner-slot>
      <div className="home-hero-track">
        <div className="home-hero-card" />
      </div>
    </section>
  );
}

/** ③ 서비스 칸 대기 — 칸 틀 그대로, 아이콘·이름 자리만 회색 */
export function HomeServiceCardsPending({ tiles }: { tiles: number }) {
  return (
    <section className="home-svc" aria-hidden>
      <div className="home-svc-grid">
        {Array.from({ length: tiles }, (_, i) => (
          <span key={i} className="home-svc-tile">
            <span className="home-svc-ic">
              <span className="home-svc-ic-duo home-ph" />
            </span>
            <span className="home-svc-name">
              <span className="home-ph home-ph-text" style={{ width: "3.2em" }} />
            </span>
          </span>
        ))}
      </div>
    </section>
  );
}

/**
 * ⑤ 내 진행 중 대기 — 지난번 이 계정이 본 줄 종류(거래·주문) 그대로, 글자 자리만 회색. 모르면(새 기기·0건) 회색 한 줄.
 * 칸 높이는 줄 수와 무관하게 고정이다(`.home-my-list` 고정 높이 · 남은 위험 설계 판 2 §2-E-5) — 데이터가 와도 칸이 자라지 않는다.
 */
export function HomeMyActivityPending({ kinds }: { kinds: readonly HomeMyActivityKind[] }) {
  const { t } = useI18n();
  return (
    <section className="home-my" aria-busy="true" data-home-my-pending>
      <h2 className="home-my-head">
        <Layers className="home-my-head-ic home-my-head-ic--m" strokeWidth={2.2} aria-hidden />
        <ClipboardList className="home-my-head-ic home-my-head-ic--t" strokeWidth={2.2} aria-hidden />
        {t("home_my_activity_title")}
      </h2>
      <ul className="home-my-list">
        {kinds.length === 0 ? (
          <li>
            <span className="home-my-row home-my-row--empty">
              <span className="home-my-text">
                <span className="home-ph home-ph-text" style={{ width: "60%" }} />
              </span>
            </span>
          </li>
        ) : null}
        {kinds.map((kind) => (
          <li key={kind}>
            <span className={`home-my-row home-my-row--${kind}`}>
              <span className="home-my-ic" aria-hidden>
                {kind === "trade" ? (
                  <>
                    <Handshake className="home-my-ic-m" strokeWidth={2} />
                    <Package className="home-my-ic-t" strokeWidth={2} />
                  </>
                ) : (
                  <Bike className="home-my-ic-mt" strokeWidth={2} />
                )}
              </span>
              <span className="home-my-text">
                <span className="home-ph home-ph-text" style={{ width: "60%" }} />
              </span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
