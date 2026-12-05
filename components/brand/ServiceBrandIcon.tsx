import {
  DIBAY_SERVICE_BRAND_ICON_COLORS,
  DIBAY_SERVICE_BRAND_ICON_OUTLINE_MIN_STROKE,
  DIBAY_SERVICE_BRAND_ICON_OUTLINE_STROKE,
  DIBAY_SERVICE_BRAND_ICON_PARTS,
  DIBAY_SERVICE_BRAND_ICON_VIEWBOX,
  type DibayServiceBrandIconPart,
  type DibayServiceBrandId,
} from "@/lib/brand/dibay-service-brand";

type ServiceBrandIconProps = {
  brand: DibayServiceBrandId;
  className?: string;
  /** 숫자면 width·height 속성. 보통은 className(CSS)으로 크기를 정한다. */
  size?: number;
  /**
   * 기본 `fill` = 색(시안 선택 모양) · `outline` = 하단 탭 비선택 회색 선(시안 svgIcon off) ·
   * `mono` = 흰 선(홈 히어로 배경) · `onGreen` = 진초록 칸 위(초록 → 흰색, 노랑 유지 · 시안 chat2) ·
   * `line` = 글자색(currentColor) 단색 선 — 둘레가 단색 선 아이콘인 자리(배달 메뉴 버튼 어두운 칸·태블릿 홈 칸).
   */
  variant?: ServiceBrandIconVariant;
};

export type ServiceBrandIconVariant = "fill" | "outline" | "mono" | "onGreen" | "line";

function partStyle(part: DibayServiceBrandIconPart, variant: ServiceBrandIconVariant): React.CSSProperties {
  const C = DIBAY_SERVICE_BRAND_ICON_COLORS;
  /** 인라인 style — 하단 바 CSS(`.app-bottom-nav-icon-svg path { stroke-width }`)가 그림 값을 덮지 않게 */
  if (variant === "mono" || variant === "line") {
    return {
      fill: "none",
      stroke: variant === "mono" ? C.W : "currentColor",
      strokeWidth: Math.max(part.sw, DIBAY_SERVICE_BRAND_ICON_OUTLINE_MIN_STROKE),
    };
  }
  if (variant === "onGreen") {
    const fillWhite = part.fill === "G" || part.fill === "L" || part.fill === "W";
    const strokeWhite = part.stroke === "G";
    return {
      fill: fillWhite ? C.W : part.fill ? C[part.fill] : "none",
      stroke: strokeWhite ? C.W : part.stroke ? C[part.stroke] : "none",
      strokeWidth: strokeWhite && part.fill ? 1 : part.sw,
    };
  }
  if (variant === "outline") {
    return {
      fill: part.fill && part.fill !== "G" ? C.W : "none",
      stroke: DIBAY_SERVICE_BRAND_ICON_OUTLINE_STROKE,
      strokeWidth: Math.max(part.sw, DIBAY_SERVICE_BRAND_ICON_OUTLINE_MIN_STROKE),
    };
  }
  return {
    fill: part.fill ? C[part.fill] : "none",
    stroke: part.stroke ? C[part.stroke] : "none",
    strokeWidth: part.sw,
  };
}

/**
 * 서비스 대표 아이콘 — 단 하나의 그리는 곳 (`lib/brand/dibay-service-brand.ts` · 시안 v14 두 색 아이콘, Owner 2026-12-05 「모든 곳에 바꿔」).
 */
export function ServiceBrandIcon({ brand, className, size, variant = "fill" }: ServiceBrandIconProps) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox={DIBAY_SERVICE_BRAND_ICON_VIEWBOX}
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      data-service-brand-icon={brand}
      data-service-brand-icon-variant={variant}
    >
      {DIBAY_SERVICE_BRAND_ICON_PARTS[brand].map((part, i) => {
        const style = partStyle(part, variant);
        if (part.tag === "circle") return <circle key={i} cx={part.cx} cy={part.cy} r={part.r} style={style} />;
        if (part.tag === "rect") {
          return <rect key={i} x={part.x} y={part.y} width={part.width} height={part.height} rx={part.rx} style={style} />;
        }
        return <path key={i} d={part.d} style={style} />;
      })}
    </svg>
  );
}

/**
 * 아이콘 컴포넌트 자리(하단 탭 레지스트리·HOME 카드·알림함 등 lucide 와 섞인 표)에 끼우는 브랜드 아이콘.
 * 이 파일의 `ServiceBrandIcon` 하나만 그린다. `strokeWidth` 는 lucide 와 같은 표에 넣기 위한 타입 자리이고 쓰지 않는다(선 두께는 시안 값 고정).
 */
export type ServiceBrandIconSlotProps = {
  className?: string;
  variant?: ServiceBrandIconVariant;
  strokeWidth?: number | string;
  "aria-hidden"?: boolean | "true" | "false";
};

const SLOT_CACHE = new Map<DibayServiceBrandId, (p: ServiceBrandIconSlotProps) => React.JSX.Element>();

export function serviceBrandIconSlot(brand: DibayServiceBrandId): (p: ServiceBrandIconSlotProps) => React.JSX.Element {
  const hit = SLOT_CACHE.get(brand);
  if (hit) return hit;
  function BrandSlotIcon({ className, variant }: ServiceBrandIconSlotProps) {
    return <ServiceBrandIcon brand={brand} className={className} variant={variant} />;
  }
  BrandSlotIcon.displayName = `ServiceBrandIcon(${brand})`;
  SLOT_CACHE.set(brand, BrandSlotIcon);
  return BrandSlotIcon;
}
