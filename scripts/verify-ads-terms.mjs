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
 * - (2026-12-01 감사 보완) 영어 값: Business/Store/Owner/Biz Cash 금지(모든 키) · 광고 키의 단독 「PTR」 금지.
 * - 어드민 광고 키(`ads_console_*`·`ads_sanction_*`·`ads_ledger_*`·`admin_ads_*`): 도메인 이름 거래·커뮤니티·배달(ko) /
 *   Trade·Community·Delivery(en) 금지 → 정보공유·마켓·DIPICK·앱 공통 / Info sharing·Market·DIPICK·App-wide.
 *   어드민 광고 키의 「사장님」 금지 → 「매장」(사장님 화면 문구는 고객 앱 관례라 범위 밖 · 설계 3절).
 *   고객·사장님 화면 키(points-ui·mypage 등)의 도메인 이름은 그 화면 용어(Owner 별도 결정)라 이 검사 범위 밖.
 * - 광고 키(ko): 보관·숨김·반환·HOLD 금지 (상태 사전: 삭제됨·일시중지 · 돈 사전: 보류·보류 해제·환불·환급).
 *
 * 의도한 예외는 ALLOW 에 키 단위로 이유와 함께 적는다. 키를 지우거나 이름을 바꾸지 않는다(값만 바꾼다).
 * ALLOW 에 있는데 더 이상 걸리지 않는 키는 실패한다(예외 목록은 줄기만 한다).
 * 실행: npm run verify:ads-terms
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const root = process.cwd();
const catalogDir = resolve(root, "lib/i18n/catalog");

/** 의도한 예외 — key: 이유 */
const ALLOW = {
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
  // 포인트 원장 저장 글자 = DB 에 저장되는 글자(옛 행과 같은 글자 · 되돌리기 짝). 화면 글자는 `point_desc_feed_ad_*`(사전 용어)로
  // 나눴다 (lib/points/point-ledger-description.ts storedKeyOf/displayKeyOf) — 저장 글자를 바꾸면 옛 행이 되돌려지지 않는다.
  point_stored_feed_ad_hold: "포인트 원장 저장 글자(옛 행 호환 · 화면은 point_desc_feed_ad_hold)",
  point_stored_feed_ad_hold_rollback: "포인트 원장 저장 글자(옛 행 호환 · 화면은 point_desc_feed_ad_hold_rollback)",
  point_stored_feed_ad_release: "포인트 원장 저장 글자(옛 행 호환 · 화면은 point_desc_feed_ad_release)",
  point_stored_feed_ad_capture: "포인트 원장 저장 글자(옛 행 호환 · 화면은 point_desc_feed_ad_capture)",
  point_stored_feed_ad_comp_refund: "포인트 원장 저장 글자(옛 행 호환 · 화면은 point_desc_feed_ad_comp_refund)",
  point_stored_feed_ad_comp_release: "포인트 원장 저장 글자(옛 행 호환 · 화면은 point_desc_feed_ad_comp_release)",
  // 보관·숨김 — 광고 상태 이름이 아닌 뜻(글 숨김·회원이 팝업 숨김·DB 보관 상태 값을 그대로 보이는 옛 화면)
  admin_delivery_ads_action_archive: "DIPICK 광고 옛 운영 화면의 보관(ARCHIVED 전환) 버튼 — 삭제와 다른 DB 동작, 새 콘솔은 삭제·되살리기",
  admin_delivery_ads_lifecycle_archived: "DIPICK 광고 DB 상태 값 ARCHIVED 표시(옛 운영 화면) — 상태 이름 바꾸면 DB 값과 어긋남",
  owner_ads_status_archived: "사장님 화면 DB 상태 ARCHIVED 표시(고객 앱 관례·사장님 화면 범위 밖)",
  delivery_ad_ops_archived: "사장님 알림 — DB 상태 ARCHIVED 안내(사장님 화면 범위 밖)",
  admin_banners_overview_col_policy: "옛 배너 현황 정책 설명 칸 — 종류별 옛 처리(보관) 설명",
  admin_banners_overview_policy_mypage: "내정보 배너 옛 정책 설명 — DB 상태 hidden·archived 설명",
  admin_banners_overview_policy_promotion: "이벤트 보관(이벤트 상태) 설명 — 광고 상태 아님",
  admin_banners_status_hidden: "내정보 배너 옛 편집 화면의 DB 상태 hidden 표시",
  admin_banners_changelog_hide: "내정보 배너 옛 변경 기록 — DB 동작 hide",
  admin_ads_err_dest_unavailable: "연결한 글이 숨김(글 상태) — 광고 상태 아님",
  admin_trade_promo_review_snapshot: "글 숨김(글 상태) — 광고 상태 아님",
  admin_trade_promotion_pause_admin_hidden: "관리자가 글을 숨겨(글 상태) 상위노출이 멈춘 이유 — 광고 상태 아님",
  admin_popup_v3_applied_note: "회원이 팝업을 숨김(오늘 하루 보지 않기) — 광고 상태 아님",
  admin_popup_applied_reason_suppressed: "회원이 팝업을 숨김 — 광고 상태 아님",
  admin_platform_popup_suppression_help: "회원 팝업 숨김(닫기) 설명 — 광고 상태 아님",
  admin_delivery_ads_schedule_no_silent_extend: "「숨김 연장 버튼 없음」 안내 — 광고 상태 아님",
  promo_err_target_unavailable: "글 숨김(글 상태) — 고객 문구",
  feed_ad_dest_paused_note: "연결한 글 숨김(글 상태) — 고객 문구",
  feed_ad_req_dest_unavailable: "글 숨김(글 상태) — 고객 문구",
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

/** 영어 돈 표기 (모든 키) — Cash 만 */
const EN_MONEY = [/(?:Business|Biz|Store|Owner) Cash/];

/** 광고 키 영어: 단독 PTR 금지 → Pull-to-refresh ad */
const EN_AD_SCOPED = [/(?<![A-Za-z-])PTR(?![A-Za-z-])/];

/** 어드민 광고 키 */
const ADMIN_AD_KEY = /^(ads_console_|ads_sanction_|ads_ledger_|admin_ads_)/;
const ADMIN_AD_KO = [/거래|커뮤니티|배달/, /사장님/];
const ADMIN_AD_EN = [/\b(?:Trade|Community|Delivery)\b/];

/** 광고 키 한국어: 상태·돈 사전 밖 */
const AD_KO_STATE_MONEY = [/보관|숨김|반환|HOLD/];

const STR = /"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/y;
const KEY = /(?:^|[\s{,])["']?([a-z0-9_]+)["']?\s*:\s*/gm;

function langEntries(source, want) {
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
    if (lang !== want) continue;
    const value = lit[1] ?? lit[2] ?? lit[3] ?? "";
    out.push({ key: m[1], value: value.replace(/\$\{[^}]*\}/g, " ") });
  }
  return out;
}

const failures = [];
const usedAllow = new Set();
function judge(name, lang, key, value, hits) {
  if (!hits.length) return;
  if (ALLOW[key]) {
    usedAllow.add(key);
    return;
  }
  failures.push(`${name} ${lang}.${key} = ${JSON.stringify(value)}  [${hits.join(" | ")}]`);
}

for (const name of readdirSync(catalogDir).sort()) {
  if (!name.endsWith(".ts")) continue;
  const source = readFileSync(join(catalogDir, name), "utf8");
  for (const { key, value } of langEntries(source, "ko")) {
    const hits = [];
    for (const re of [...MONEY, ...AD_NAMES]) if (re.test(value)) hits.push(re.source);
    if (AD_KEY.test(key)) for (const re of [...AD_SCOPED, ...AD_KO_STATE_MONEY]) if (re.test(value)) hits.push(re.source);
    if (ADMIN_AD_KEY.test(key)) for (const re of ADMIN_AD_KO) if (re.test(value)) hits.push(re.source);
    judge(name, "ko", key, value, hits);
  }
  for (const { key, value } of langEntries(source, "en")) {
    const hits = [];
    for (const re of EN_MONEY) if (re.test(value)) hits.push(re.source);
    if (AD_KEY.test(key)) for (const re of EN_AD_SCOPED) if (re.test(value)) hits.push(re.source);
    if (ADMIN_AD_KEY.test(key)) for (const re of ADMIN_AD_EN) if (re.test(value)) hits.push(re.source);
    judge(name, "en", key, value, hits);
  }
}

// 예외 목록은 줄기만 한다 — 더 이상 걸리지 않는 예외 키는 지운다
for (const key of Object.keys(ALLOW)) {
  if (!usedAllow.has(key)) failures.push(`ALLOW ${key} — 더 이상 금지 표기가 없음: 예외 목록에서 지우세요`);
}

if (failures.length) {
  console.error(`FAIL: verify-ads-terms — 금지 표기 ${failures.length}건 (plan.html §1·§3 용어 사전)`);
  for (const f of failures) console.error(`  ${f}`);
  process.exit(1);
}
console.log(`PASS: verify-ads-terms (예외 ${usedAllow.size}건: ${[...usedAllow].join(", ") || "없음"})`);
