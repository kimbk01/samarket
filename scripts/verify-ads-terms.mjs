#!/usr/bin/env node
/**
 * 광고·돈 용어 사전 검사 — 카탈로그 한국어 값에 금지 표기 0건.
 * 근거: docs/audit/ads-contract-redesign-2026-11-30/plan.html §1(돈 단위)·§3(용어 사전), impl-spec §5.
 *
 * - 돈 표기(모든 한국어 값): 캐시·코인·비즈니스/매장/Owner Cash·Business Cash·판매/쿠폰/매장 Coin·회원 Point·D-Point·한국어 화면 「Point」 금지.
 *   → 「Cash」「Coin」(한국어 화면도 영어 표기, Owner D1) · 「포인트」.
 * - 광고 종류 이름(모든 한국어 값): PTR 띠·마이 배너·게시물 상위 노출·포인트 상위노출·포인트 노출 신청·피드 광고·Feed Ads·
 *   이벤트 히어로 배너·프로모션 배너·인라인 배너·보상 연장·Admin 직접 등록·승인대기·상위노출 종료·팝업 종료·광고 종료 금지.
 * - 광고 상태·버튼·광고주(광고 키만): 일시정지·일시 중지·노출 중지·정지·중지·강제 종료·노출 종료·거절·검토 대기·심사중·
 *   히어로·배달 배너·오너·신청자 금지 → 일시중지·종료·반려·승인 대기·DIPICK 배너·이벤트 배너·회원/매장/운영자.
 *
 * 의도한 예외는 ALLOW 에 키 단위로 이유와 함께 적는다. 키를 지우거나 이름을 바꾸지 않는다(값만 바꾼다).
 * 실행: npm run verify:ads-terms
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const root = process.cwd();
const catalogDir = resolve(root, "lib/i18n/catalog");

/** 의도한 예외 — key: 이유 */
const ALLOW = {
  community_top_fix_badge: "고객 배지 「포인트 노출」(D-30 확정) — 정보공유 상위노출 고객 표시",
  admin_cm_slo_unread_home_bootstrap: "메신저 지표 — 「세션 캐시」는 기기 임시 데이터 뜻(돈 아님), 메신저 문구는 범위 밖",
  admin_launch_intro_preview_stop: "인트로 미리보기 재생 멈춤 버튼(■ 정지) — 광고 일시중지가 아님",
  admin_access_need_community_promotion: "운영자 계정 정지 — 광고 상태가 아님",
  admin_promotion_schedule_end: "이벤트 노출 기간 입력칸(종료 일시) — 버튼이 아님",
  gift_u5_panel_promo_owner_burden: "상품권 프로모션 비용 부담 주체 — 광고 아님(상품권 화면)",
  // 종료 귀책 「해당 없음」(none) — 사전의 종료 사유 4개(운영 사유·광고주 사유·정책 위반·기간 만료)에 대응 값이 없다.
  // 이름만 바꾸면 뜻이 틀려지므로 유지하고, 새 광고 상세(C1)에서 선택지 자체를 쓰지 않는다.
  admin_ads_none_no_refund: "종료 귀책 none — 대응 사전 값 없음(새 화면에서 선택지 제거 대상)",
  stores_ad_end_fault_none: "종료 귀책 none — 대응 사전 값 없음(새 화면에서 선택지 제거 대상)",
  admin_trade_promo_fault_none: "종료 귀책 none — 대응 사전 값 없음(새 화면에서 선택지 제거 대상)",
  // 포인트 원장 설명 = DB 에 저장되는 글자. 옛 행 번역·관리자 화면 호환 계약(lib/points/point-ledger-description.ts,
  // lib/points/__tests__/reaudit-1127-point-ledger-description.test.ts 「저장 글자 = 예전 코드」) — 값을 바꾸면 옛 행이 번역되지 않는다.
  point_desc_feed_ad_hold: "포인트 원장 저장 문구(옛 행 호환 계약)",
  point_desc_feed_ad_hold_rollback: "포인트 원장 저장 문구(옛 행 호환 계약)",
  point_desc_feed_ad_release: "포인트 원장 저장 문구(옛 행 호환 계약)",
  point_desc_feed_ad_capture: "포인트 원장 저장 문구(옛 행 호환 계약)",
  point_desc_feed_ad_comp_refund: "포인트 원장 저장 문구(옛 행 호환 계약)",
  point_desc_feed_ad_comp_release: "포인트 원장 저장 문구(옛 행 호환 계약)",
};

const MONEY = [
  /캐시/,
  /코인/,
  /(?:비즈니스|비즈|매장) ?Cash|Owner Cash|Business Cash/,
  /(?:판매|쿠폰|매장) Coin/,
  /D-Point/,
  /(?<![A-Za-z])Point(?![A-Za-z])/,
];

const AD_NAMES = [
  /PTR 띠/,
  /마이 배너/,
  /게시물 상위 ?노출/,
  /포인트 상위 ?노출/,
  /포인트 노출 신청/,
  /피드 광고/,
  /Feed Ads/i,
  /이벤트 히어로 배너/,
  /프로모션 배너/,
  /인라인 배너/,
  /보상 ?연장/,
  /Admin 직접 등록/,
  /승인대기/,
  /상위노출 종료/,
  /팝업 종료/,
  /광고 종료/,
];

const AD_KEY =
  /(^|_)(ads?|ad3|ads3|ptr|promo|promotions?|boosts?|feed_ad|launch_intro|my_banner|banner_ad)(_|$)|^admin_banners_|^admin_popup_|platform_popup|^owner_ads_|^delivery_ad|^mypage_oa_ads|^post_ad/;

const AD_SCOPED = [
  /일시정지/,
  /일시 중지/,
  /노출 중지/,
  /(?<![가-힣])정지/,
  /(?<!일시|판매 |사용 |발송 |반복 )중지/,
  /강제 ?종료|강제중단/,
  /노출 종료(?!일|\s*\(|\s*시각|는)/,
  /거절/,
  /검토 대기/,
  /심사 ?중/,
  /히어로/,
  /배달 배너/,
  /오너/,
  /신청자/,
  /(?:사장님|회원) 사유|해당 없음/,
];

const STR = /"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/y;
const KEY = /(?:^|[\s{,])["']?([a-z0-9_]+)["']?\s*:\s*/gm;

function koEntries(source) {
  const blocks = [...source.matchAll(/\b(ko|en)\s*:\s*\{/g)].map((m) => [m.index, m[1]]);
  const out = [];
  for (const m of source.matchAll(KEY)) {
    const start = m.index + m[0].length;
    STR.lastIndex = start;
    const lit = STR.exec(source);
    if (!lit) continue;
    let lang = null;
    for (const [pos, l] of blocks) {
      if (pos < m.index) lang = l;
      else break;
    }
    if (lang !== "ko") continue;
    const value = lit[1] ?? lit[2] ?? lit[3] ?? "";
    out.push({ key: m[1], value: value.replace(/\$\{[^}]*\}/g, " ") });
  }
  return out;
}

const failures = [];
const usedAllow = new Set();
for (const name of readdirSync(catalogDir).sort()) {
  if (!name.endsWith(".ts")) continue;
  const source = readFileSync(join(catalogDir, name), "utf8");
  for (const { key, value } of koEntries(source)) {
    const hits = [];
    for (const re of [...MONEY, ...AD_NAMES]) if (re.test(value)) hits.push(re.source);
    if (AD_KEY.test(key)) for (const re of AD_SCOPED) if (re.test(value)) hits.push(re.source);
    if (!hits.length) continue;
    if (ALLOW[key]) {
      usedAllow.add(key);
      continue;
    }
    failures.push(`${name} ${key} = ${JSON.stringify(value)}  [${hits.join(" | ")}]`);
  }
}

if (failures.length) {
  console.error(`FAIL: verify-ads-terms — 금지 표기 ${failures.length}건 (plan.html §1·§3 용어 사전)`);
  for (const f of failures) console.error(`  ${f}`);
  process.exit(1);
}
console.log(`PASS: verify-ads-terms (예외 ${usedAllow.size}건: ${[...usedAllow].join(", ") || "없음"})`);
