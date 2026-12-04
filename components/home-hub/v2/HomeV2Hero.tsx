"use client";

import type { ReactNode } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { pickHomeText } from "@/lib/home/home-layout-contract";
import { splitHomeV2Highlight, type HomeV2IconSlot, type HomeV2Look, type HomeV2PresetId } from "@/lib/home/home-v2-hero-contract";
import { HomeV2Icon, type HomeV2IconName } from "@/components/home-hub/v2/home-v2-icons";
import type { MessageKey } from "@/lib/i18n/message-key";

export const HOME_V2_DEFAULT_PERSON = "/images/home-v2/hero-default.webp";

/** 아이콘 5칸 고정 자리·색 (시안 v12 o1~o5) */
const SLOT_DEF: Record<HomeV2IconSlot, { pos: string; tone: "" | "y" | "g"; icon: HomeV2IconName; label: MessageKey; delay: string }> = {
  stores: { pos: "hv2-o1", tone: "", icon: "stores", label: "home_v2_icon_stores", delay: ".45s" },
  trade: { pos: "hv2-o2", tone: "y", icon: "trade", label: "home_v2_icon_trade", delay: ".5s" },
  chat: { pos: "hv2-o3", tone: "g", icon: "chatOnGreen", label: "home_v2_icon_chat", delay: ".65s" },
  philife: { pos: "hv2-o4", tone: "", icon: "philife", label: "home_v2_icon_philife", delay: ".75s" },
  moim: { pos: "hv2-o5", tone: "", icon: "moim", label: "home_v2_icon_moim", delay: ".85s" },
};
const SLOT_ORDER: HomeV2IconSlot[] = ["stores", "trade", "chat", "philife", "moim"];

const RAIN: { left: string; d: string; w: string; icon: HomeV2IconName }[] = [
  { left: "12%", d: "7s", w: "1.2s", icon: "trade" },
  { left: "46%", d: "9s", w: "3s", icon: "stores" },
  { left: "78%", d: "8s", w: "2s", icon: "trade" },
  { left: "30%", d: "10s", w: "5s", icon: "chat" },
  { left: "62%", d: "7.5s", w: "6s", icon: "philife" },
];

export function HomeV2Copy({ text }: { text: string }) {
  return (
    <>
      {splitHomeV2Highlight(text).map((p, i) =>
        p.hi ? (
          <span key={i} className="hi">
            {p.text}
          </span>
        ) : (
          <span key={i}>{p.text}</span>
        )
      )}
    </>
  );
}

/**
 * 홈 v2 히어로 — 배경·움직임·사람 그림·아이콘 5개·문구 (어드민 꾸미기 값 그대로).
 * 앱 홈과 어드민 미리보기가 같은 부품을 쓴다. 아이콘 누름·뱃지는 부모가 정한다(목적지·뱃지 고정 — 설계 §2-1).
 */
export function HomeV2Hero({
  look,
  presetId,
  header,
  canOpen,
  badges,
  onOpen,
  language,
}: {
  look: HomeV2Look;
  presetId: HomeV2PresetId;
  header: ReactNode;
  /** 비회원 = false — 아이콘을 누를 수 없고 뱃지도 없다 */
  canOpen: boolean;
  badges: Partial<Record<HomeV2IconSlot, number>>;
  onOpen: (slot: HomeV2IconSlot) => void;
  language: string;
}) {
  const { t } = useI18n();
  const title = pickHomeText(look.title, language);
  const subtitle = pickHomeText(look.subtitle, language);
  const bgPhoto = look.background.kind === "photo" ? look.background.url : null;
  return (
    <div
      className="hv2-hero"
      data-home-v2-hero
      data-preset={presetId}
      style={bgPhoto ? { ["--hv2-hero-bg" as string]: `linear-gradient(rgba(0,0,0,.35),rgba(0,0,0,.45)), url("${bgPhoto}") center/cover` } : undefined}
    >
      <div className="hv2-stage">
        <div className="hv2-rain" aria-hidden>
          {RAIN.map((r, i) => (
            <i key={i} style={{ left: r.left, ["--d" as string]: r.d, ["--w" as string]: r.w }}>
              <HomeV2Icon name={r.icon} mono />
            </i>
          ))}
        </div>
        <div className="hv2-people hv2-pop">
          {/* eslint-disable-next-line @next/next/no-img-element -- 어드민이 올린 투명 그림 · 크기 고정 칸 */}
          <img src={look.personImageUrl || HOME_V2_DEFAULT_PERSON} alt="" width={560} height={430} decoding="async" fetchPriority="high" />
        </div>
        {SLOT_ORDER.map((slot) => {
          const d = SLOT_DEF[slot];
          const img = look.iconImages[slot];
          const mk = slot === "trade";
          const badge = canOpen ? (badges[slot] ?? 0) : 0;
          const label = t(d.label);
          return (
            <button
              key={slot}
              type="button"
              className={`hv2-obj hv2-pop ${d.pos} ${d.tone} ${mk ? "mk" : ""}`}
              style={{ animationDelay: d.delay }}
              aria-label={canOpen ? label : `${label} · ${t("home_v2_icons_guest_aria")}`}
              aria-disabled={canOpen ? undefined : true}
              tabIndex={canOpen ? 0 : -1}
              data-home-v2-icon={slot}
              onClick={() => {
                if (canOpen) onOpen(slot);
              }}
            >
              <i>
                {img ? (
                  // eslint-disable-next-line @next/next/no-img-element -- 어드민 아이콘 그림
                  <img src={img} alt="" />
                ) : (
                  <HomeV2Icon name={d.icon} />
                )}
              </i>
              {mk && look.marketHighlight ? <b className="rb">{t("home_v2_free_sticker")}</b> : null}
              {badge > 0 ? <span className="nb">{badge > 99 ? "99+" : badge}</span> : null}
            </button>
          );
        })}
      </div>
      {header}
      <div className="hv2-copy">
        <b>
          <HomeV2Copy text={title} />
        </b>
        {subtitle ? <small>{subtitle}</small> : null}
      </div>
    </div>
  );
}

/** 팔기 탭 그림 */
export function HomeV2SellImage({ look }: { look: HomeV2Look }) {
  const s = look.sellTab;
  if (s.image === "none") return null;
  return (
    <span className="si" aria-hidden>
      {s.image === "custom" && s.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- 어드민 그림
        <img src={s.imageUrl} alt="" />
      ) : (
        <HomeV2Icon name={s.image === "gift" ? "gift" : "trade"} />
      )}
    </span>
  );
}
