/**
 * 홈 v2 아이콘 그림 — 시안 v12 `ICONS` 와 같은 모양 (초록 #0A5A2B · 노랑 #FFC933 · 흰색).
 * `mono` = 히어로 배경에 흘러내리는 흰 선 그림.
 */
const C = { G: "#0A5A2B", Y: "#FFC933", W: "#FFFFFF", L: "#E3F1E7" } as const;
type Fill = keyof typeof C | null;
type Part = { tag: "path" | "circle" | "rect"; a: Record<string, string | number>; fill: Fill; stroke: Fill; sw: number };

const p = (d: string, fill: Fill, stroke: Fill, sw: number): Part => ({ tag: "path", a: { d }, fill, stroke, sw });
const circle = (cx: number, cy: number, r: number, fill: Fill, stroke: Fill, sw: number): Part => ({ tag: "circle", a: { cx, cy, r }, fill, stroke, sw });
const rect = (x: number, y: number, w: number, h: number, rx: number, fill: Fill, stroke: Fill, sw: number): Part => ({
  tag: "rect",
  a: { x, y, width: w, height: h, rx },
  fill,
  stroke,
  sw,
});

const PHONE =
  "M24.5 21.6v3.1a2.1 2.1 0 0 1-2.3 2.1A20.8 20.8 0 0 1 4.3 8.8 2.1 2.1 0 0 1 6.4 6.5h3.1a2.1 2.1 0 0 1 2.1 1.8c.1 1 .4 2 .7 2.9a2.1 2.1 0 0 1-.5 2.2l-1.3 1.3a16.8 16.8 0 0 0 6.3 6.3l1.3-1.3a2.1 2.1 0 0 1 2.2-.5c.9.3 1.9.6 2.9.7a2.1 2.1 0 0 1 1.8 2.1z";

export const HOME_V2_ICON_PARTS = {
  trade: [p("M6.5 11h19l-1.3 15a2.2 2.2 0 0 1-2.2 2H10a2.2 2.2 0 0 1-2.2-2z", "Y", "G", 2), p("M11.5 14v-4a4.5 4.5 0 0 1 9 0v4", null, "G", 2.2)],
  stores: [
    rect(3.5, 8.5, 11, 9, 1.6, "Y", "G", 1.8),
    p("M8 24h9.5l3.5-9h3.5l3.5 9", null, "G", 2.2),
    p("M21.5 9h3.5l1.5 6", null, "G", 2.2),
    circle(8, 24, 3.6, "W", "G", 2.2),
    circle(25.5, 24, 3.6, "W", "G", 2.2),
  ],
  chat: [p(PHONE, "L", "G", 2), p("M19 4a9 9 0 0 1 9 9", null, "Y", 2.6), p("M19 8.6a4.4 4.4 0 0 1 4.4 4.4", null, "Y", 2.6)],
  /** telRING 초록 칸 위 흰·노랑 */
  chatOnGreen: [p(PHONE, "W", "W", 1), p("M19 4a9 9 0 0 1 9 9", null, "Y", 2.6), p("M19 8.6a4.4 4.4 0 0 1 4.4 4.4", null, "Y", 2.6)],
  philife: [
    rect(3.5, 3.5, 17, 21.5, 2, "W", "G", 2.2),
    p("M8 9.5h8M8 14h8M8 18.5h4", null, "G", 2),
    p("M15.2 17h13.3l-1 10.4a1.9 1.9 0 0 1-1.9 1.7h-7.5a1.9 1.9 0 0 1-1.9-1.7z", "Y", "G", 2),
    p("M18.8 19.6v-2.4a3.05 3.05 0 0 1 6.1 0v2.4", null, "G", 2),
  ],
  moim: [
    circle(7.5, 11.5, 3.2, "G", null, 0),
    circle(24.5, 11.5, 3.2, "G", null, 0),
    p("M2 25a5.5 5.5 0 0 1 11 0zM19 25a5.5 5.5 0 0 1 11 0z", "G", null, 0),
    circle(16, 9.5, 4.2, "Y", "G", 1.6),
    p("M8.8 27a7.2 7.2 0 0 1 14.4 0z", "Y", "G", 1.6),
  ],
  gift: [
    rect(5, 14, 22, 13.5, 1.6, "Y", "G", 1.8),
    rect(3.5, 9.5, 25, 5.5, 1.4, "Y", "G", 1.8),
    p("M16 9.5v18", null, "G", 2.6),
    p("M16 9.5c-1.5-3.6-6.5-4.6-6.5-1.6 0 1.4 2.4 1.6 6.5 1.6zM16 9.5c1.5-3.6 6.5-4.6 6.5-1.6 0 1.4-2.4 1.6-6.5 1.6z", null, "G", 1.8),
  ],
} as const satisfies Record<string, readonly Part[]>;

export type HomeV2IconName = keyof typeof HOME_V2_ICON_PARTS;

export function HomeV2Icon({ name, mono = false, className }: { name: HomeV2IconName; mono?: boolean; className?: string }) {
  const parts = HOME_V2_ICON_PARTS[name] as readonly Part[];
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={className}>
      {parts.map((part, i) => {
        const fill = mono ? "none" : part.fill ? C[part.fill] : "none";
        const stroke = mono ? "#FFFFFF" : part.stroke ? C[part.stroke] : "none";
        const sw = mono ? Math.max(part.sw, 1.9) : part.sw;
        const Tag = part.tag;
        return <Tag key={i} {...part.a} fill={fill} stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />;
      })}
    </svg>
  );
}
