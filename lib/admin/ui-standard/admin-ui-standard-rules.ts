/**
 * UI/UX/CTA 표준 래칫 규칙 (수정 계획 2-8) — 메뉴 화면 래칫과 전수 래칫이 같은 규칙을 쓴다.
 * 테스트 전용 (node fs 없이 문자열만 검사).
 *
 * ── 어드민 UI·UX·CTA SSOT 계약 S1~S12 대응표 (어드민 감사 7단계 1부 · 2026-12-04) ──
 * | 규칙 | 내용 | 표준 부품 | 강제 |
 * | S1  | 페이지 머리 1개: 제목·설명·오른쪽 주 버튼 ≤1·보조 ≤2 (600 미만 폭은 제목 아래) | `components/admin/AdminPageHeader.tsx` (`actions`) | 전수 래칫 `rawPageTitle`·`missingPageHeader` · 버튼 개수 시험 |
 * | S2  | 목록 = 상태 칩 → 거름 줄 → 표준 표 → 쪽 넘김 · 줄 누르면 상세 서랍 | `AdminFilterBar`·`AdminManagementTableViewport`·`AdminDetailDrawer`·`AdminPagination` | 기존 |
 * | S2  | (표) 원시 `<table>` 은 표준 틀 `AdminManagementTableViewport` 안에서만 | 〃 | 전수 래칫 `rawTable` (재감사 v2 §6-11 — 기준선 고정, 늘면 실패) |
 * | S3  | 등록·수정 = 시트 + 아래 고정 「취소 / 저장」(저장 초록 1개) | `AdminFormSheet` + `AdminFormSheetSaveBar` (기존 고정 바 부품이 없어 이것을 표준으로) | 전수 래칫 `inlineSaveButton` (재감사 v2 §6-11) |
 * | S4  | 위험 동작 = 빨간 버튼 + 사유 확인창 + 감사 기록 | `confirmAdminAction`·`useAdminConfirmDialog` | 기존 `directConfirm`·`confirmPath`·`literalConfirmLevel` |
 * | S5  | 결과 안내 = 공용 토스트 1개 (왼쪽 아래 3초 · 오류는 닫을 때까지 · 최대 3개) | `components/admin/ui/AdminToastHost.tsx` (`useAdminToast` · 셸에 1개) | 전수 래칫 `localNoticeState` |
 * | S6  | 권한 없는 버튼 = 숨기지 않고 꺼서 이유 표시 (링크는 `useCanOpenAdminRoute` 로 숨김 유지) | `AdminGuardedButton` · `useAdminWriteGuard().buttonProps` | 이유 표시 시험 + 전수 래칫 `clickTimeGuard` (재감사 v2 §6-11·§4-5) |
 * | S7  | 문구는 키로만 · CTA 어휘는 `ADMIN_CTA` | `admin-cta.ts` · 카탈로그 | 기존 `forbiddenCta` + 전수 래칫 `inlineKo`·`inlineEn`·`langTernary` (재감사 v2 §6-12) |
 * | S8  | 모서리 4px(`rounded-ui-rect`) · 떠 있는 시트·대화상자만 12~24px · 원·pill 만 `rounded-full` | 토큰 | 전수 래칫 `nonstandardRadius` (`rounded-3xl`·`rounded-[Npx]`·`SamarketThumbnail` 기본 12px 포함 · 재감사 v2 §6-12) |
 * | S9  | 숫자·시간 형식 | `admin-format.ts`·`formatAdminManilaDateTime` | 기존 `localeFormat` |
 * | S10 | 4종 상태 | `AdminStateViews` | 기존 `missingStateViews` |
 * | S11 | 태블릿·폰 표 (1024 미만 가로 스크롤 · 600 미만 카드) | `AdminTableCardModeHost` | 기존 |
 * | S12 | 배지·대시보드 숫자 = 처리 대기 집계 하나 | `admin_action_queue_counts` | 기존 DB12 계약 시험 |
 * 전수 래칫 기준선: `lib/admin/__tests__/admin-ui-standard-baseline.json` (늘면 실패 · 줄면 기준선을 낮추라고 실패).
 */
import { ADMIN_CTA_FORBIDDEN, ADMIN_CTA_FORBIDDEN_EXACT } from "@/lib/admin/ui-standard/admin-cta";

const ALLOWED_PX = new Set(["12", "13", "14", "16", "20"]);

export const ADMIN_UI_STANDARD_RULES: Record<string, (src: string) => string[]> = {
  /** 2-2 버튼 — `<button>` 직접 사용 금지 (AdminActionButton·AdminChipButton·AdminTabs 등) */
  rawButton: (s) => s.match(/<button\b/g) ?? [],
  /** 2-3 확인창 — 앱 공용 대화상자·브라우저 대화상자 직접 호출 금지 (confirmAdminAction · useAdminConfirmDialog) */
  directConfirm: (s) => s.match(/\b(?:dibayConfirm|dibayPrompt|window\.confirm|window\.prompt|window\.alert)\(/g) ?? [],
  /** 2-7 시간·숫자 — 기기 로캘·시간대 포맷 금지 (formatAdminManilaDateTime · formatAdminNumber · formatAdminPhp) */
  localeFormat: (s) => s.match(/\.toLocale(?:String|DateString|TimeString)\(|\bIntl\.(?:DateTimeFormat|NumberFormat)\b/g) ?? [],
  /** 2-7 색 — Tailwind 원색·hex 금지 (sam-* · admin-console 변수) */
  rawColor: (s) =>
    s.match(
      /\b(?:text|bg|border|ring|divide|outline|from|to|via|fill|stroke|accent|decoration|placeholder)-(?:gray|slate|zinc|neutral|stone|red|blue|green|amber|emerald|yellow|orange|indigo|purple|pink|rose|sky|teal|cyan|lime|violet|fuchsia)-\d{2,3}\b|(?<![\w-])\[?#[0-9a-fA-F]{6}\b/g
    ) ?? [],
  /** 2-7 글자 크기 — 12·13·14·16·20 만 */
  fontSize: (s) => [
    ...[...s.matchAll(/\btext-\[(\d+)px\]/g)].filter((m) => !ALLOWED_PX.has(m[1])).map((m) => m[0]),
    ...(s.match(/\btext-(?:lg|2xl|3xl|4xl|5xl)\b/g) ?? []),
  ],
  /** 2-1 CTA 어휘 — 금지 단어 */
  forbiddenCta: (s) => [
    ...ADMIN_CTA_FORBIDDEN.flatMap((f) => (s.includes(f.word) ? [`${f.word}→${f.use}`] : [])),
    ...ADMIN_CTA_FORBIDDEN_EXACT.flatMap((f) =>
      new RegExp(`(?:>\\s*${f.word}\\s*<|["'\`]${f.word}["'\`])`).test(s) ? [`${f.word}→${f.use}`] : []
    ),
  ],
};

/** 떠 있는 시트·대화상자·서랍 파일 — 오버레이 반경 계약(12~24px)을 쓰는 곳이라 `nonstandardRadius` 대상 밖. */
export const ADMIN_UI_OVERLAY_FILE = /(?:Sheet|Dialog|Drawer|Modal|Popover|Overlay)[A-Za-z]*\.tsx$/;

/** 표준 페이지 머리 자체 — `<h1>` 을 정의하는 곳. */
export const ADMIN_PAGE_HEADER_FILE = "components/admin/AdminPageHeader.tsx";

/** 화면이 스스로 들고 있는 결과 안내 state 이름 (S5 — 공용 토스트 `useAdminToast` 로 옮길 대상). */
const LOCAL_NOTICE_STATE_NAME =
  /^(?:notice|toast|flash|feedback|msg|message|banner|success|actionError|actionErr|saveError|saveErr|actionResult|saveResult|\w+(?:Notice|Msg|Message|Toast|Flash|Feedback))$/;
/**
 * 재감사 v2 §6-12 — 오류 state 이름(`error`·`err`·`errorMsg`…). 읽기 오류는 `AdminErrorState` 로 그리는 정상 사용이라,
 * **변경 요청(POST·PATCH·PUT·DELETE)을 보내면서 공용 토스트를 쓰지 않는** 파일에서만 결과 안내 state 로 센다.
 */
const LOCAL_ERROR_STATE_NAME = /^(?:error|err|errorMsg|errMsg|errorText|errText|saveErrorText)$/;
const SENDS_MUTATION = /method:\s*["'](?:POST|PATCH|PUT|DELETE)["']/;
/**
 * 오류 state 를 화면에 직접 그림 — 판단 기준 (재감사 v2 §6-12 · `admin-ui-standard-rv2-rules.test.ts`):
 * - 버튼을 눌러 생긴 실패(저장·삭제·발송 등)는 공용 토스트 `toast.error(adminErrorMessage(…))` 로만 안내한다.
 * - 목록·상세를 **처음 읽다 실패**해 화면 자리에 남겨야 하는 상태만 state 로 두고 `AdminErrorState`(표준 오류 부품)로 그린다.
 * - 그래서 오류 state 를 JSX 글자(`>{error}<`)로 쓰거나, `{error && <p…>}`·`{error ? <div…>` 처럼 표준 오류 부품이 아닌 태그로 그리면 위반.
 */
function rendersErrorStateRaw(s: string, name: string): boolean {
  const n = name.replace(/[$]/g, "\\$&");
  const child = new RegExp(`(?:>|^)\\s*\\{\\s*${n}\\s*\\}\\s*(?:<|$)`, "m");
  const cond = new RegExp(`\\{\\s*${n}\\s*(?:&&|\\?)\\s*\\(?\\s*<(?!Admin(?:ErrorState|ForbiddenState)\\b)[A-Za-z]`);
  return child.test(s) || cond.test(s);
}

/** 표준 저장 바·시트 부품 자체. */
export const ADMIN_FORM_SHEET_FILE = "components/admin/AdminFormSheet.tsx";
/** 막힘 버튼 부품·판정 훅 자체 (`guard()` 를 정의하는 곳). */
const WRITE_GUARD_DEFINITION = /^components\/admin\/(?:ui\/AdminGuardedButton\.tsx|access\/use-admin-route-access\.ts)$/;
/** 표준 표 틀 자체. */
const TABLE_VIEWPORT_DEFINITION = /AdminManagementTableViewport\.tsx$/;
/** 시트 안 저장 CTA (CTA 어휘 `save` 또는 `*_save` 키 · 「저장」 글자). */
const SAVE_CTA = /adminCta\(\s*["']save["']|\bt\(\s*["'][a-z0-9_]*_save["']\s*\)|>\s*\uC800\uC7A5\s*</g;
/** 사용자에게 보이는 영어 문장 (JSX 글자 · placeholder/title/aria-label/label 속성). 약어(PHP·ID·URL·CSV·API·OK)는 제외. */
const INLINE_EN_TEXT = />\s*[A-Za-z][A-Za-z']+(?:\s+[A-Za-z'.,!?]+){1,}\s*</g;
const INLINE_EN_ATTR = /\b(?:placeholder|title|aria-label|label)=\s*"[A-Za-z][A-Za-z ,.'!?-]{2,}"/g;
const INLINE_EN_ABBR = /^(?:>\s*(?:PHP|ID|URL|CSV|API|OK)\s*<|\w[\w-]*=\s*"(?:URL|PHP|CSV|API|ID)")$/;

/**
 * 어드민 감사 7단계 (화면 통일 · §4 S1·S5·S7·S8) — 전수 래칫에만 넣는 규칙 (기준선에서 시작해 0 까지 줄인다).
 * 메뉴 화면 래칫(`ADMIN_UI_STANDARD_RULES` 위반 0)에는 넣지 않는다 — 2부 변환이 끝나면 옮긴다.
 * 입력은 주석을 지운 소스와 저장소 기준 파일 경로.
 */
export const ADMIN_UI_UNIFY_RULES: Record<string, (src: string, file: string) => string[]> = {
  /** S1 — 페이지 제목을 `<h1>` 으로 직접 그림 (`AdminPageHeader` 를 쓴다). */
  rawPageTitle: (s, file) => (file === ADMIN_PAGE_HEADER_FILE ? [] : (s.match(/<h1\b/g) ?? [])),
  /**
   * S5 — 화면 자체 결과 안내 state (`const [notice, setNotice] = useState` 등). 공용 토스트(`useAdminToast`)로 옮긴다.
   * 그림 배너 데이터(`useState<AdminBanner…>`)는 안내가 아니라 제외.
   */
  localNoticeState: (s) =>
    [...s.matchAll(/const\s*\[\s*(\w+)\s*,\s*set\w+\s*\]\s*=\s*useState\b(<[^>(]*>?)?/g)]
      .filter((m) => LOCAL_NOTICE_STATE_NAME.test(m[1]) && !/^<\s*AdminBanner\b/.test(m[2] ?? ""))
      .map((m) => m[1]),
  /**
   * S5 (재감사 v2 §6-12) — 결과 안내를 오류 state(`error`·`err`…)로 보이는 곳. 변경 요청을 보내면서 공용 토스트를 쓰지 않는
   * 파일에서만 센다(읽기 오류는 `AdminErrorState` 정상 사용). `localNoticeState` 이름 검사가 빠뜨리던 형태 — 기준선 감소만.
   */
  localErrorState: (s) =>
    SENDS_MUTATION.test(s)
      ? [...s.matchAll(/const\s*\[\s*(\w+)\s*,\s*set\w+\s*\]\s*=\s*useState\b/g)]
          .filter((m) => LOCAL_ERROR_STATE_NAME.test(m[1]))
          .filter((m) => !/\buseAdminToast\b/.test(s) || rendersErrorStateRaw(s, m[1]))
          .map((m) => m[1])
      : [],
  /** S7 — 화면 코드 안 한국어 (주석 제외, 한글이 있는 줄 수). 문구는 카탈로그 키로만. */
  inlineKo: (s) => s.split("\n").filter((line) => /[가-힣]/.test(line)).map((line) => line.trim().slice(0, 40)),
  /**
   * S8 — 시트·대화상자 밖의 비표준 둥글기. 화면 모서리는 `rounded-ui-rect`(4px).
   * Tailwind 기본(md·lg·xl·2xl·3xl) + 임의 값 `rounded-[Npx]`(4px·`var(--ui-radius-rect)` 제외)
   * + 회원 앱 썸네일(`SamarketThumbnail`, 기본 12px)을 둥글기 지정 없이 쓰는 곳 (재감사 v2 §6-12).
   */
  nonstandardRadius: (s, file) =>
    ADMIN_UI_OVERLAY_FILE.test(file)
      ? []
      : [
          ...(s.match(/\brounded-(?:md|lg|xl|2xl|3xl)\b/g) ?? []),
          ...(s.match(/\brounded-\[[^\]]+\]/g) ?? []).filter((h) => !/^rounded-\[(?:4px|var\(--ui-radius-rect\)|length:var\(--overlay-radius-[a-z]+\))\]$/.test(h)),
          ...[...s.matchAll(/<SamarketThumbnail\b[^>]*?\/?>/g)]
            .filter((m) => !/\broundedClassName=/.test(m[0]))
            .map(() => "SamarketThumbnail(12px)"),
        ],
  /**
   * S3 (재감사 v2 §6-11) — 시트 안 저장 버튼을 직접 그림. 등록·수정 시트(`<AdminFormSheet`)와 떠 있는 시트·대화상자 파일은
   * 아래 고정 바 `AdminFormSheetSaveBar` 를 쓴다. 바 없이 시트를 쓰면 1, 바 없이 저장 CTA 를 그리면 CTA 마다 1.
   */
  inlineSaveButton: (s, file) => {
    if (file === ADMIN_FORM_SHEET_FILE || /AdminFormSheetSaveBar/.test(s)) return [];
    const out: string[] = [];
    if (/<AdminFormSheet\b/.test(s)) out.push("AdminFormSheet without AdminFormSheetSaveBar");
    if (ADMIN_UI_OVERLAY_FILE.test(file) || /<AdminFormSheet\b/.test(s)) out.push(...(s.match(SAVE_CTA) ?? []));
    return out;
  },
  /**
   * S6 (재감사 v2 §6-11) — 버튼을 켜 둔 채 누를 때 `guard()` 로 막고 대화상자를 띄움(이유가 눌러야 보임).
   * 권한이 없으면 `AdminGuardedButton`(꺼짐 + 이유)으로 그린다.
   */
  clickTimeGuard: (s, file) =>
    WRITE_GUARD_DEFINITION.test(file) ? [] : (s.match(/\.guard\(\)|=\{\s*\w+\.guard\s*\}/g) ?? []),
  /** S2 (재감사 v2 §6-11) — 표준 표 틀 없이 `<table>` 을 그림 (기준선 고정 — 늘면 실패). */
  rawTable: (s, file) => {
    if (TABLE_VIEWPORT_DEFINITION.test(file)) return [];
    /** 표마다 틀 1개 — 틀 1개로 여러 표를 통과시키지 않는다 (틀 수만큼만 빼고 남은 표를 센다). */
    const tables = s.match(/<table\b/g) ?? [];
    const frames = (s.match(/<AdminManagementTableViewport\b/g) ?? []).length;
    return tables.slice(frames);
  },
  /** S7 (재감사 v2 §6-12) — 화면 코드 안 영어 문장(JSX 글자·placeholder·title·aria-label·label). 문구는 키로. */
  inlineEn: (s, file) =>
    file.endsWith(".tsx")
      ? [...(s.match(INLINE_EN_TEXT) ?? []), ...(s.match(INLINE_EN_ATTR) ?? [])].filter((h) => !INLINE_EN_ABBR.test(h.trim()))
      : [],
  /**
   * S7 (재감사 v2 §6-12) — 언어 삼항 `language === "en" ? … : …`. 문구는 `t("키")`, 서버가 준 두 언어 값은
   * `pickByLanguage(language, ko, en)`, 언어 코드는 `language` 그대로(이미 `AppLanguageCode`) · `appLanguageOf(x)`,
   * 날짜 로캘은 `adminDateLocaleTag(language)` (`lib/i18n/pick-by-language.ts` · `components/admin/i18n/admin-date-locale.ts`).
   */
  langTernary: (s, file) =>
    file === ADMIN_DATE_LOCALE_FILE ? [] : (s.match(/\b(?:language|lang)\s*===\s*["']en["']\s*\?/g) ?? []),
};

/** 날짜 로캘 태그 단일 정의 (`adminDateLocaleTag`) — 언어 삼항이 정의 그 자체. */
export const ADMIN_DATE_LOCALE_FILE = "components/admin/i18n/admin-date-locale.ts";

/** S1 — 화면(page.tsx + import 한 관리자 파일) 어디에도 `AdminPageHeader` 가 없음 (화면당 1). */
export function adminScreenMissingPageHeader(closureSources: readonly string[]): boolean {
  return !closureSources.some((src) => /<AdminPageHeader\b/.test(src));
}
