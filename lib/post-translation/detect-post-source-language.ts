/**
 * 글의 원래 언어 판정 (ko · en · other) — 화면(버튼을 보일지)과 서버(번역할지)가 같은 함수를 쓴다.
 * 외부 호출 없는 글자 세기. 계약: `post-translation-contract.ts`.
 *
 * 규칙
 * 1. 주소·사진 표시·이메일·숫자는 빼고 센다.
 * 2. 한글 글자 1개 = 로마자 2개로 친다(한글 한 음절이 로마자 여러 개 분량). 한글 쪽이 같거나 많으면 ko.
 *    또 한글이 4글자 이상이고 로마자가 한글의 6배 이하이면 ko — 필리핀 한국어 글은 지명·단지·상품 이름을
 *    영어로 많이 섞는다(예: 「BGC 근처 condo 2BR 월세」). 영어 글 속 한글 이름 1~3글자는 en 으로 남는다.
 * 3. 로마자 글이면 영어 기능어와 따갈로그어 기능어 수를 비교해, 따갈로그어 쪽이 많으면 other(따갈로그어·타글리시 등).
 * 4. 그 밖의 글자(한자·가나·태국어 등)가 가장 많으면 other.
 * 5. 글자가 거의 없으면(이모지·숫자뿐) null — 번역할 것이 없다(버튼 없음).
 */
import type { PostSourceLang } from "@/lib/post-translation/post-translation-contract";
import { isLegacyImportedSystemLine } from "@/lib/community/community-display-fallbacks";
import { isTradeAppendNoteHeadingLine } from "@/lib/trade/trade-lifecycle-policy";
import { stripUsedCarTradeDirectionPrefix } from "@/lib/trade/used-car-title-direction";

const URL_RE = /https?:\/\/[^\s<>"'`]+/gi;
const MD_IMAGE_RE = /!\[[^\]]*\]\([^)]*\)/g;
const EMAIL_RE = /[\w.+-]+@[\w-]+\.[\w.-]+/g;
const HANGUL_RE = /[\uAC00-\uD7A3\u3131-\u318E]/g;
const LATIN_RE = /[A-Za-z\u00C0-\u024F]/g;
/** 한자·가나·태국어·키릴·아랍 등 — 글자를 코드에 쓰지 않고 범위로만 (i18n SSOT §1) */
const OTHER_SCRIPT_RE =
  /[\u0400-\u04FF\u0600-\u06FF\u0E00-\u0E7F\u3040-\u30FF\u4E00-\u9FFF]/g;
const WORD_RE = /[a-z']+/g;

/** 영어 기능어 */
const ENGLISH_FUNCTION_WORDS = new Set([
  "the",
  "and",
  "is",
  "are",
  "was",
  "were",
  "for",
  "with",
  "to",
  "of",
  "in",
  "you",
  "your",
  "it",
  "this",
  "that",
  "on",
  "be",
  "have",
  "has",
  "will",
  "can",
  "not",
  "or",
  "from",
  "by",
  "we",
  "they",
  "my",
  "our",
  "if",
  "please",
  "price",
  "only",
  "good",
  "condition",
  "new",
  "used",
  "sale",
  "selling",
  "available",
]);

/** 따갈로그어 기능어 (영어 단어와 겹치는 at·is 등은 넣지 않는다) */
const TAGALOG_FUNCTION_WORDS = new Set([
  "ang",
  "ng",
  "mga",
  "sa",
  "na",
  "ay",
  "ko",
  "mo",
  "po",
  "lang",
  "naman",
  "ito",
  "yung",
  "kasi",
  "para",
  "may",
  "wala",
  "hindi",
  "siya",
  "ako",
  "ikaw",
  "kayo",
  "natin",
  "namin",
  "din",
  "rin",
  "pa",
  "ba",
  "nga",
  "kung",
  "pag",
  "dito",
  "doon",
  "yan",
  "iyan",
  "ninyo",
  "nila",
  "niya",
  "kami",
  "tayo",
  "sila",
  "lahat",
  "pero",
  "salamat",
  "pwede",
  "puwede",
  "meron",
  "mayroon",
  "bili",
  "benta",
  "presyo",
  "maganda",
  "bago",
  "gamit",
]);

const MIN_LETTERS = 2;
/** 규칙 2 — 영어가 섞인 한국어 글 */
const KO_MIN_MIXED_HANGUL = 4;
const KO_MIXED_LATIN_RATIO = 6;

function countMatches(s: string, re: RegExp): number {
  return s.match(re)?.length ?? 0;
}

export function detectPostSourceLanguage(
  text: string | null | undefined
): PostSourceLang | null {
  if (!text) return null;
  const cleaned = text
    .replace(MD_IMAGE_RE, " ")
    .replace(URL_RE, " ")
    .replace(EMAIL_RE, " ");
  const hangul = countMatches(cleaned, HANGUL_RE);
  const latin = countMatches(cleaned, LATIN_RE);
  const other = countMatches(cleaned, OTHER_SCRIPT_RE);
  if (hangul + latin + other < MIN_LETTERS) return null;

  if (other > hangul * 2 && other > latin) return "other";
  if (
    hangul * 2 >= latin ||
    (hangul >= KO_MIN_MIXED_HANGUL && hangul * KO_MIXED_LATIN_RATIO >= latin)
  )
    return "ko";

  let en = 0;
  let tl = 0;
  for (const w of cleaned.toLowerCase().match(WORD_RE) ?? []) {
    if (ENGLISH_FUNCTION_WORDS.has(w)) en += 1;
    else if (TAGALOG_FUNCTION_WORDS.has(w)) tl += 1;
  }
  if (tl >= 2 && tl > en) return "other";
  return "en";
}

/** 원래 언어가 화면 언어와 다를 때만 번역 버튼을 보인다 (레거시 공통 규칙) */
export function shouldOfferPostTranslation(
  sourceLang: PostSourceLang | null,
  viewerLang: string | null | undefined
): boolean {
  if (!sourceLang) return false;
  if (viewerLang !== "ko" && viewerLang !== "en") return false;
  return sourceLang !== viewerLang;
}

/**
 * 판정·번역에 쓰는 제목 — 앱이 붙인 중고차 거래 방향 머리말은 뺀다(작성자 글이 아니고 화면이 뱃지로 그림).
 * 화면(버튼)·서버(판정·번역 원문) 같은 값.
 */
export function postTranslationSourceTitle(
  title: string | null | undefined
): string {
  return stripUsedCarTradeDirectionPrefix(title ?? "");
}

/**
 * 버튼 판정에 쓰는 글 — 제목 + 평문 본문(서식 글도 평문 content 가 블록에서 만들어져 저장된다).
 * 앱이 저장한 고정 안내 줄(마켓 「[추가 안내]」 머리글·가져온 글 출처 줄)은 작성자 언어가 아니라 뺀다 — 번역 조각에서도 빠지는 줄.
 */
export function postTranslationDetectionText(
  title: string | null | undefined,
  content: string | null | undefined
): string {
  const body = (content ?? "")
    .split("\n")
    .filter(
      (line) =>
        !isTradeAppendNoteHeadingLine(line) && !isLegacyImportedSystemLine(line)
    )
    .join("\n");
  return `${postTranslationSourceTitle(title)}\n${body}`;
}
