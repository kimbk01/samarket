/**
 * UI/UX/CTA 표준 래칫 (수정 계획 2-8) — `ADMIN_UI_STANDARD_SCREENS` 의 화면(page.tsx + 화면 전용 컴포넌트)은
 * 아래 위반이 0건이어야 한다. 공용 부품(components/admin/ui · components/ui)과 lib 는 대상 밖.
 * 관리자 공용 그림 칸(components/admin/media — 앱 진입 어드민 v3 §1, 투명 확인 격자 무늬)도 공용 부품으로 본다(전수 래칫이 검사).
 * 회원 앱 화면 부품(components/navigation · components/launch-intro 인트로 플레이어 · components/trust 매너 배터리 · 거래 글쓰기 미리보기가 쓰는 layout·my·notifications·philife·write — 관리자 화면이 그대로 쓴다)도 대상 밖.
 * 광고·팝업·이벤트·당겨서 새로고침 미리보기가 쓰는 회원 앱 부품(피드 광고 캐러셀 · 그림 1장 업로드 부품 components/ads/creative-upload — 회원 피드 배너 신청 화면과 같은 부품, 광고 설계 v4 §4 · 고객센터 본문 · 이벤트 상세 · 팝업 표현·부품 · PTR 슬롯·띠)도 대상 밖.
 * 사장님 앱 공용: 배달 구역 편집기(DeliveryServiceAreaEditorCore) · 배달 광고 배너·운영 패널·미리보기 부품(components/stores/advertising 6개)도 대상 밖.
 * 배달·매장 미리보기가 쓰는 회원·사장님 앱 부품(components/addresses 주소 · components/stores 의 commission·browse·home 카드와 피드 토큰 · 사장님 영업 스위치 StoreOpsOnOffSwitch · 상품권 카드 DibayGiftCertificateFace·GiftVisualCard)도 대상 밖.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ADMIN_UI_STANDARD_RULES } from "@/lib/admin/ui-standard/admin-ui-standard-rules";
import { ADMIN_UI_STANDARD_SCREENS } from "@/lib/admin/ui-standard/admin-ui-standard-screens";

const ROOT = process.cwd();
const SHARED = [/^components\/ui\//, /^components\/admin\/ui\//, /^components\/admin\/media\//, /^components\/i18n\//, /^components\/navigation\//, /^components\/launch-intro\//, /^components\/trust\//, /^components\/(?:layout|my|notifications|philife|write)\//, /^components\/addresses\//, /^components\/stores\/(?:commission|browse|home)\//, /^components\/stores\/store-feed-tokens\.ts$/, /^components\/business\/admin\/StoreOpsOnOffSwitch\.tsx$/, /^components\/gift-certificate\/(?:DibayGiftCertificateFace|GiftVisualCard)\.tsx$/, /^components\/ads\/FeedAdBannerCarousel\.tsx$/, /^components\/ads\/creative-upload\//, /^components\/notices\/CustomerCenterSafeMarkdownBody\.tsx$/, /^components\/platform-events\/PlatformEventDetailContent\.tsx$/, /^components\/platform-popup\/(?:presentations|primitives)\//, /^components\/ptr\/(?:DibayPtrSlot|DibayPtrRevealBand)\.tsx$/, /^components\/delivery\/DeliveryServiceAreaEditorCore\.tsx$/, /^components\/stores\/advertising\/(?:DeliveryAdBanner|DeliveryAdOperationsComposer|DeliveryAdOperationsPanel|DeliveryAdOperationsTimeline|DeliveryAdOwnerPhoneFrame|DeliveryAdPlacementPreview)\.tsx$/, /^lib\//];

function resolveImport(spec: string, from: string): string | null {
  let p: string;
  if (spec.startsWith("@/")) p = spec.slice(2);
  else if (spec.startsWith(".")) p = path.join(path.dirname(from), spec);
  else return null;
  for (const ext of ["", ".tsx", ".ts", "/index.tsx", "/index.ts"]) {
    const f = p + ext;
    const abs = path.join(ROOT, f);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile() && /\.(tsx|ts)$/.test(f)) return f;
  }
  return null;
}

/** page.tsx 에서 시작해 화면 전용 파일(공용 제외)을 모두 모은다. */
export function adminScreenFiles(route: string): string[] {
  const start = `app${route}/page.tsx`;
  const seen = new Set<string>();
  const stack = [start];
  while (stack.length) {
    const f = stack.pop()!;
    if (seen.has(f)) continue;
    seen.add(f);
    const src = fs.readFileSync(path.join(ROOT, f), "utf8");
    for (const m of src.matchAll(/(?:from|import)\s*\(?\s*"([^"]+)"/g)) {
      const r = resolveImport(m[1], f);
      if (r && !SHARED.some((re) => re.test(r)) && !/\.test\.tsx?$/.test(r)) stack.push(r);
    }
  }
  return [...seen].sort();
}

/** 주석 제거 (규칙은 코드만 본다). */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

/** 어드민 감사 9단계 L6: 이동만 하던 화면은 next.config 이동 표로 옮겨 page.tsx 가 없다 — 화면 파일 검사 대상 밖 */
const CONFIG_REDIRECT_SOURCES = new Set(
  (JSON.parse(fs.readFileSync(path.join(ROOT, "config/admin-legacy-redirects.json"), "utf8")) as Array<{ source: string }>).map(
    (r) => r.source
  )
);

describe("UI/UX/CTA 표준 래칫 — 적용 화면 위반 0건", () => {
  for (const [ws, routes] of Object.entries(ADMIN_UI_STANDARD_SCREENS)) {
    it(`${ws}: 화면 파일 위반 0건`, () => {
      const violations: string[] = [];
      for (const route of routes) {
        if (CONFIG_REDIRECT_SOURCES.has(route)) continue;
        expect(fs.existsSync(path.join(ROOT, `app${route}/page.tsx`)), `${route} page.tsx`).toBe(true);
        for (const f of adminScreenFiles(route)) {
          const src = stripComments(fs.readFileSync(path.join(ROOT, f), "utf8"));
          for (const [rule, find] of Object.entries(ADMIN_UI_STANDARD_RULES)) {
            const hits = find(src);
            if (hits.length) violations.push(`${f} · ${rule} · ${[...new Set(hits)].slice(0, 5).join(", ")} (${hits.length})`);
          }
        }
      }
      expect([...new Set(violations)]).toEqual([]);
    });
  }
});
