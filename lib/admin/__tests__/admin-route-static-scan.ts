/**
 * 관리자 route 정적 검사 공용 도구 (재감사 v2 §4) — 시험 전용.
 * 파일 목록·주석 제거·처리기 본문 자르기를 한 곳에 둔다.
 */
import fs from "node:fs";
import path from "node:path";

export const ROOT = process.cwd();

export function readRepo(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

export function walkFiles(relDir: string, pred: (rel: string) => boolean): string[] {
  const out: string[] = [];
  const abs = path.join(ROOT, relDir);
  if (!fs.existsSync(abs)) return out;
  const stack = [abs];
  while (stack.length) {
    const d = stack.pop()!;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        if (e.name === "__tests__" || e.name === "node_modules") continue;
        stack.push(p);
      } else {
        const rel = path.relative(ROOT, p).split(path.sep).join("/");
        if (pred(rel)) out.push(rel);
      }
    }
  }
  return out.sort();
}

/** `app/api/admin/**\/route.ts` */
export function adminRouteFiles(): string[] {
  return walkFiles("app/api/admin", (rel) => rel.endsWith("/route.ts"));
}

/** route 파일 → API 주소 (`/api/admin/...`) */
export function apiPathOfRouteFile(rel: string): string {
  return "/" + rel.replace(/^app\//, "").replace(/\/route\.ts$/, "");
}

/** 주석 제거 (문자열 안 `//` 는 대충 보존 — 정적 검사용) */
export function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, (m, p1: string) => p1 + " ".repeat(m.length - p1.length));
}

export type HandlerBody = { method: string; body: string; startLine: number };

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

/** `export async function GET(...) { ... }` 본문을 중괄호 짝으로 잘라 낸다. 재수출(`export { GET } from`)은 제외. */
export function exportedHandlers(src: string): HandlerBody[] {
  const code = stripComments(src);
  const out: HandlerBody[] = [];
  for (const m of METHODS) {
    const rx = new RegExp(`export\\s+(?:async\\s+)?function\\s+${m}\\s*\\(`, "g");
    const hit = rx.exec(code);
    if (!hit) continue;
    // 인자 괄호를 건너뛴 뒤 첫 `{` (반환 타입 안 `{` 를 피하려고 괄호 깊이 0 에서 `)` 다음의 `{`)
    let i = hit.index + hit[0].length;
    let depth = 1;
    while (i < code.length && depth > 0) {
      if (code[i] === "(") depth++;
      else if (code[i] === ")") depth--;
      i++;
    }
    // 반환 타입 `: Promise<...>` 건너뛰기 — 꺾쇠 안의 `{` 는 무시
    let angle = 0;
    while (i < code.length) {
      const c = code[i];
      if (c === "<") angle++;
      else if (c === ">") angle--;
      else if (c === "{" && angle <= 0) break;
      i++;
    }
    const start = i;
    depth = 0;
    for (; i < code.length; i++) {
      if (code[i] === "{") depth++;
      else if (code[i] === "}") {
        depth--;
        if (depth === 0) break;
      }
    }
    out.push({ method: m, body: code.slice(start, i + 1), startLine: code.slice(0, start).split("\n").length });
  }
  return out;
}

/** 구조 정리 에이전트가 지우는 중인 죽은 route (재감사 v2 §7). 병합 뒤 파일이 없어지면 이 목록은 아무것도 거르지 않는다. */
export const PENDING_DELETION_ADMIN_ROUTES: ReadonlySet<string> = new Set([
  "/api/admin/ad-applications",
  "/api/admin/ad-products",
  "/api/admin/ad-products/[id]",
  "/api/admin/ads",
  "/api/admin/ads-control-plane",
  "/api/admin/ads/[adId]",
  "/api/admin/advertising/hero-placement-slots",
  "/api/admin/advertising/other-surfaces",
  "/api/admin/categories/[categoryId]/post-count",
  "/api/admin/chat/block-history",
  "/api/admin/community-promotion-orders",
  "/api/admin/community-promotion-orders/[id]",
  "/api/admin/community-reports",
  "/api/admin/customer-platform/overview",
  "/api/admin/delivery-ads/[campaignId]/actions",
  "/api/admin/delivery-ads/[campaignId]/extend",
  "/api/admin/delivery-ads/[campaignId]/performance",
  "/api/admin/delivery-ads/business-cash",
  "/api/admin/feed-ad-requests",
  "/api/admin/feed-ad-requests/[id]/audit",
  "/api/admin/finance-control-plane",
  "/api/admin/gift-certificates/promo/settle",
  "/api/admin/home-layout/upload",
  "/api/admin/messenger-call-sounds",
  "/api/admin/messenger-call-sounds/upload",
  "/api/admin/notification-campaigns/[campaignId]/test-send",
  "/api/admin/order-match-chat-alert-sound",
  "/api/admin/philife/engine/posts",
  "/api/admin/philife/engine/posts/[postId]",
  "/api/admin/platform-inquiries/[id]",
  "/api/admin/platform-popup-campaigns/[campaignId]/copy",
  "/api/admin/platform-popup-requests",
  "/api/admin/platform-popup-requests/[requestId]",
  "/api/admin/platform-popup-requests/[requestId]/actions",
  "/api/admin/posts/bulk-delete",
  "/api/admin/prelaunch-reset/dry-run",
  "/api/admin/prelaunch-reset/execute",
  "/api/admin/promoted-items",
  "/api/admin/service-categories",
  "/api/admin/stats/dashboard",
  "/api/admin/stats/summary",
  "/api/admin/store-banner-ads",
  "/api/admin/store-delivery-alert-sound",
  "/api/admin/store-orders/[orderId]/approve-refund",
  "/api/admin/store-orders/[orderId]/cancel-request",
  "/api/admin/store-orders/[orderId]/mark-paid",
  "/api/admin/store-orders/bulk-delete",
  "/api/admin/store-paid-ads",
  "/api/admin/store-point-charges",
  "/api/admin/store-point-charges/[id]",
  "/api/admin/store-point-policies",
  "/api/admin/store-points",
  "/api/admin/store-points/[storeId]/adjust",
  "/api/admin/store-points/summary",
  "/api/admin/support/guidance",
  "/api/admin/trade-ad-point-holds",
  "/api/admin/trade-ad-products",
  "/api/admin/trade-post-ads",
  "/api/admin/trade-promotion-orders",
  "/api/admin/trade-promotion-orders/[id]",
  "/api/admin/trade/point-charges",
  "/api/admin/trade/point-charges/[id]",
  "/api/admin/trade/promotions/[id]",
]);

export function isPendingDeletionRouteFile(rel: string): boolean {
  return PENDING_DELETION_ADMIN_ROUTES.has(apiPathOfRouteFile(rel));
}
