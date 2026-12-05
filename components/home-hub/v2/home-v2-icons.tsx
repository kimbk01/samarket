import { ServiceBrandIcon } from "@/components/brand/ServiceBrandIcon";
import type { DibayServiceBrandId } from "@/lib/brand/dibay-service-brand";

/**
 * 홈 v2 아이콘 — 서비스 그림은 서비스 대표 아이콘(`ServiceBrandIcon`, 시안 v14 · Owner 2026-12-05 「모든 곳에 바꿔」) 그대로.
 * 여기만의 그림 = 선물(`gift`). `chatOnGreen` = telRING 진초록 칸 위 흰 전화. `mono` = 히어로 배경에 흘러내리는 흰 선 그림.
 */
const BRAND_OF = {
  trade: "MARKET",
  stores: "DIPICK",
  chat: "LETARING",
  chatOnGreen: "LETARING",
  philife: "LOUNGE",
  moim: "CREW",
} as const satisfies Record<string, DibayServiceBrandId>;

export type HomeV2IconName = keyof typeof BRAND_OF | "gift";

const G = "#0A5A2B";
const Y = "#FFC933";

function GiftIcon({ mono, className }: { mono: boolean; className?: string }) {
  const fill = mono ? "none" : Y;
  const stroke = mono ? "#FFFFFF" : G;
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={className} fill="none" strokeLinecap="round" strokeLinejoin="round">
      <rect x={5} y={14} width={22} height={13.5} rx={1.6} fill={fill} stroke={stroke} strokeWidth={mono ? 1.9 : 1.8} />
      <rect x={3.5} y={9.5} width={25} height={5.5} rx={1.4} fill={fill} stroke={stroke} strokeWidth={mono ? 1.9 : 1.8} />
      <path d="M16 9.5v18" stroke={stroke} strokeWidth={2.6} />
      <path
        d="M16 9.5c-1.5-3.6-6.5-4.6-6.5-1.6 0 1.4 2.4 1.6 6.5 1.6zM16 9.5c1.5-3.6 6.5-4.6 6.5-1.6 0 1.4-2.4 1.6-6.5 1.6z"
        stroke={stroke}
        strokeWidth={mono ? 1.9 : 1.8}
      />
    </svg>
  );
}

export function HomeV2Icon({ name, mono = false, className }: { name: HomeV2IconName; mono?: boolean; className?: string }) {
  if (name === "gift") return <GiftIcon mono={mono} className={className} />;
  const variant = mono ? "mono" : name === "chatOnGreen" ? "onGreen" : "fill";
  return <ServiceBrandIcon brand={BRAND_OF[name]} variant={variant} className={className} />;
}
