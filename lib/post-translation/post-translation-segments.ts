/**
 * 게시물 번역 — 원문을 번역 조각으로 쪼개고, 번역된 조각으로 같은 모양의 글을 다시 만든다 (순수 함수 · 서버 사용).
 *
 * 지키는 것
 * - 서식 글(`content_blocks`): 블록 종류·순서·사진·링크 주소는 원문 그대로, 글자만 바꾼다.
 *   굵게·기울임·링크는 `<b>…</b>` `<i>…</i>` `<a1>…</a1>` 표시로 보내 번역문 안 위치를 다시 맞춘다(텔레그램 방식).
 *   표시가 깨져 돌아오면 그 조각은 서식 없이 번역 글자만 쓴다.
 * - 주소·사진 표시(`![](…)`)는 `[[1]]` 같은 자리표로 바꿔 보내고 되돌린다. 자리표가 하나라도 빠지거나 늘면
 *   그 조각은 원문을 그대로 쓴다(주소를 잃지 않게).
 * - 저장 형식의 고정 안내 줄(가져온 글 출처 줄·마켓 덧붙이기 머리글)은 보내지 않는다 — 화면이 언어별로 바꿔 그린다.
 * - 글자가 없는 줄(빈 줄·주소만·이모지만)은 보내지 않는다.
 */
import {
  contentFromRichBlocks,
  type ImportedContentBlock,
  type RichRun,
} from "@/lib/community/imported-content-blocks";
import {
  isLegacyImportedSourceLinkText,
  isLegacyImportedSystemLine,
} from "@/lib/community/community-display-fallbacks";
import { isTradeAppendNoteHeadingLine } from "@/lib/trade/trade-lifecycle-policy";
import type { PostTranslationPayload } from "@/lib/post-translation/post-translation-contract";

export type PostTranslationSource = {
  title: string;
  content: string;
  contentBlocks: readonly ImportedContentBlock[] | null;
};

/** 번역 조각 하나가 넘지 않는 길이 — 긴 줄은 문장 끝에서 나눈다 */
export const MAX_SEGMENT_CHARS = 3000;

const IMG_TOKEN_RE = /!\[[^\]]*\]\((?:[^()]|\([^()]*\))+\)/g;
const URL_TOKEN_RE = /https?:\/\/[^\s<>"'`]+/g;
const PLACEHOLDER_RE = /\[\[(\d+)\]\]/g;
const TAG_RE = /<\/?(?:b|i|a\d+)>/g;
const LETTER_RE = /[\p{L}]/u;

type InlineProtected = { encoded: string; tokens: string[] };

/** 주소·사진 표시 → `[[n]]` (n 은 조각 안에서 0부터) */
export function protectInline(
  text: string,
  tokens: string[] = []
): InlineProtected {
  const swap = (m: string) => {
    tokens.push(m);
    return `[[${tokens.length - 1}]]`;
  };
  const encoded = text.replace(IMG_TOKEN_RE, swap).replace(URL_TOKEN_RE, swap);
  return { encoded, tokens };
}

/** 자리표가 모두 정확히 한 번씩 있을 때만 되돌린다. 아니면 null */
export function restoreInline(
  translated: string,
  tokens: readonly string[]
): string | null {
  const seen = new Array<number>(tokens.length).fill(0);
  for (const m of translated.matchAll(PLACEHOLDER_RE)) {
    const n = Number(m[1]);
    if (!Number.isInteger(n) || n < 0 || n >= tokens.length) return null;
    seen[n]! += 1;
  }
  if (seen.some((c) => c !== 1)) return null;
  return translated.replace(
    PLACEHOLDER_RE,
    (_m, d: string) => tokens[Number(d)]!
  );
}

function hasLetters(encoded: string): boolean {
  return LETTER_RE.test(encoded.replace(PLACEHOLDER_RE, ""));
}

/** 긴 글을 문장 끝(마침표·물음표·느낌표·줄바꿈 뒤 공백)에서 max 이하 조각으로. 이어 붙이면 원문과 같다 */
export function splitLongText(text: string, max = MAX_SEGMENT_CHARS): string[] {
  if (text.length <= max) return [text];
  const out: string[] = [];
  let rest = text;
  while (rest.length > max) {
    const window = rest.slice(0, max);
    let cut = -1;
    for (const m of window.matchAll(/[.!?\u3002][)"'\]]*\s+/g))
      cut = (m.index ?? 0) + m[0].length;
    if (cut <= 0) {
      const sp = window.lastIndexOf(" ");
      cut = sp > max / 2 ? sp + 1 : max;
    }
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest) out.push(rest);
  return out;
}

// ── 서식 조각(runs) ↔ 표시 글자 ────────────────────────────────────────────

type RunsEncoded = { encoded: string; hrefs: string[] } | null;

/** runs → `<a0><b>…</b></a0>` 표시 글자. 사용자 글에 이미 같은 표시가 있으면 null(서식 없이 보낸다) */
export function encodeRuns(runs: readonly RichRun[]): RunsEncoded {
  const hrefs: string[] = [];
  let out = "";
  for (const r of runs) {
    if (TAG_RE.test(r.text)) {
      TAG_RE.lastIndex = 0;
      return null;
    }
    TAG_RE.lastIndex = 0;
    let open = "";
    let close = "";
    if (r.href) {
      hrefs.push(r.href);
      const n = hrefs.length - 1;
      open += `<a${n}>`;
      close = `</a${n}>` + close;
    }
    if (r.b) {
      open += "<b>";
      close = "</b>" + close;
    }
    if (r.i) {
      open += "<i>";
      close = "</i>" + close;
    }
    out += open + r.text + close;
  }
  return { encoded: out, hrefs };
}

/** 표시 글자 → runs. 짝이 안 맞거나 없는 링크 번호면 null */
export function decodeRuns(
  encoded: string,
  hrefs: readonly string[]
): RichRun[] | null {
  const stack: string[] = [];
  const out: RichRun[] = [];
  let last = 0;
  const pushText = (text: string) => {
    if (!text) return;
    const run: RichRun = { text };
    if (stack.includes("b")) run.b = true;
    if (stack.includes("i")) run.i = true;
    const a = stack.find((s) => s.startsWith("a"));
    if (a) run.href = hrefs[Number(a.slice(1))]!;
    const prev = out[out.length - 1];
    if (prev && prev.b === run.b && prev.i === run.i && prev.href === run.href)
      prev.text += text;
    else out.push(run);
  };
  for (const m of encoded.matchAll(TAG_RE)) {
    pushText(encoded.slice(last, m.index));
    last = (m.index ?? 0) + m[0].length;
    const tag = m[0];
    const name = tag.replace(/[</>]/g, "");
    if (tag.startsWith("</")) {
      if (stack[stack.length - 1] !== name) return null;
      stack.pop();
    } else {
      if (stack.includes(name)) return null;
      if (name.startsWith("a")) {
        const n = Number(name.slice(1));
        if (
          !Number.isInteger(n) ||
          n < 0 ||
          n >= hrefs.length ||
          stack.some((s) => s.startsWith("a"))
        )
          return null;
      }
      stack.push(name);
    }
  }
  pushText(encoded.slice(last));
  if (stack.length) return null;
  return out;
}

function stripTags(s: string): string {
  return s.replace(TAG_RE, "");
}

// ── 조각 목록 ────────────────────────────────────────────────────────────

/** 보낼 조각 하나 — 번역 결과를 받는 쪽(apply)이 원문 자리로 되돌린다 */
type Slot = {
  /** 모델에 보내는 글자(자리표·서식 표시 포함) */
  send: string;
  tokens: string[];
  /** 번역 결과 → 이 자리에 넣을 값. null 이면 원문 유지 */
  apply: (translated: string | null) => void;
};

export type PostTranslationPlan = {
  /** 모델에 보낼 글자 목록(순서 고정) */
  segments: string[];
  /** 번역된 글자 목록(같은 길이)으로 결과를 만든다 */
  build: (translated: readonly string[]) => {
    payload: PostTranslationPayload;
    fallbackCount: number;
  };
};

/** 평문 한 덩어리(여러 줄) — 줄 단위로, 고정 안내 줄·글자 없는 줄은 그대로. 돌려주는 함수 = 모든 apply 뒤의 결과 */
function planPlainText(
  text: string,
  slots: Slot[],
  onFallback: () => void
): () => string {
  const lines = text.split("\n");
  const outLines = [...lines];
  lines.forEach((line, li) => {
    if (
      !line.trim() ||
      isLegacyImportedSystemLine(line) ||
      isTradeAppendNoteHeadingLine(line)
    )
      return;
    const pieces = splitLongText(line);
    const outPieces = [...pieces];
    pieces.forEach((piece, pi) => {
      const { encoded, tokens } = protectInline(piece);
      if (!hasLetters(encoded)) return;
      slots.push({
        send: encoded,
        tokens,
        apply: (translated) => {
          const restored =
            translated == null ? null : restoreInline(translated, tokens);
          if (restored == null) {
            onFallback();
            return;
          }
          outPieces[pi] = restored;
          outLines[li] = outPieces.join("");
        },
      });
    });
  });
  return () => outLines.join("\n");
}

/** 서식 조각이 있는 글자(runs) 또는 평문 글자 하나 */
function planRich(
  text: string,
  runs: readonly RichRun[] | undefined,
  slots: Slot[],
  onDone: (value: { text: string; runs?: RichRun[] }) => void,
  onFallback: () => void
): void {
  const encodedRuns = runs && runs.length ? encodeRuns(runs) : null;
  const source = encodedRuns ? encodedRuns.encoded : text;
  const { encoded, tokens } = protectInline(source);
  if (!hasLetters(stripTags(encoded))) return;
  slots.push({
    send: encoded,
    tokens,
    apply: (translated) => {
      const restored =
        translated == null ? null : restoreInline(translated, tokens);
      if (restored == null) {
        onFallback();
        return;
      }
      if (encodedRuns) {
        const decoded = decodeRuns(restored, encodedRuns.hrefs);
        if (decoded && decoded.length) {
          onDone({ text: decoded.map((r) => r.text).join(""), runs: decoded });
          return;
        }
        // 서식 표시가 깨짐 → 번역 글자는 살리고 서식만 뺀다
        onDone({ text: stripTags(restored) });
        return;
      }
      onDone({ text: stripTags(restored) });
    },
  });
}

/**
 * 원문 → 번역 계획. 제목 → 본문 순서.
 * 서식 글이면 블록만(평문 content 는 번역 블록에서 다시 만든다), 아니면 평문 content 를 줄 단위로.
 */
export function planPostTranslation(
  source: PostTranslationSource
): PostTranslationPlan {
  const slots: Slot[] = [];
  let fallbackCount = 0;
  const fallback = () => {
    fallbackCount += 1;
  };

  const titleResult = planPlainText(source.title, slots, fallback);

  const blocks: ImportedContentBlock[] | null = source.contentBlocks?.length
    ? source.contentBlocks.map(
        (b) => structuredClone(b) as ImportedContentBlock
      )
    : null;
  let contentResult: (() => string) | null = null;

  if (blocks) {
    for (const block of blocks) {
      switch (block.t) {
        case "p":
        case "quote":
          planRich(
            block.text,
            block.runs,
            slots,
            (v) => {
              block.text = v.text;
              if (v.runs) block.runs = v.runs;
              else delete block.runs;
            },
            fallback
          );
          break;
        case "h":
          planRich(
            block.text,
            undefined,
            slots,
            (v) => (block.text = v.text),
            fallback
          );
          break;
        case "ul":
        case "ol":
          block.items.forEach((item, idx) => {
            const itemRuns = block.itemRuns?.[idx];
            planRich(
              item,
              itemRuns,
              slots,
              (v) => {
                block.items[idx] = v.text;
                if (block.itemRuns)
                  block.itemRuns[idx] = v.runs ?? [{ text: v.text }];
              },
              fallback
            );
          });
          break;
        case "table":
          block.rows.forEach((row, ri) =>
            row.forEach((cell, ci) =>
              planRich(
                cell,
                undefined,
                slots,
                (v) => (block.rows[ri]![ci] = v.text),
                fallback
              )
            )
          );
          break;
        case "img":
          if (block.caption)
            planRich(
              block.caption,
              undefined,
              slots,
              (v) => (block.caption = v.text),
              fallback
            );
          if (block.alt)
            planRich(
              block.alt,
              undefined,
              slots,
              (v) => (block.alt = v.text),
              fallback
            );
          break;
        case "link":
          if (!isLegacyImportedSourceLinkText(block.text)) {
            planRich(
              block.text,
              undefined,
              slots,
              (v) => (block.text = v.text),
              fallback
            );
          }
          break;
      }
    }
  } else {
    contentResult = planPlainText(source.content, slots, fallback);
  }

  return {
    segments: slots.map((s) => s.send),
    /** 한 계획에 1번만 부른다(블록 사본을 그 자리에서 바꾼다) */
    build: (translated) => {
      fallbackCount = 0;
      slots.forEach((slot, i) => slot.apply(translated[i] ?? null));
      return {
        payload: {
          title: titleResult(),
          content: blocks
            ? contentFromRichBlocks(blocks)
            : contentResult?.() ?? source.content,
          contentBlocks: blocks,
        },
        fallbackCount,
      };
    },
  };
}

/** 모델 1회에 보낼 묶음 — 글자 수·조각 수 상한 안에서 순서대로 */
export function batchSegments(
  segments: readonly string[],
  maxChars = 3500,
  maxItems = 60
): number[][] {
  const batches: number[][] = [];
  let cur: number[] = [];
  let size = 0;
  segments.forEach((s, i) => {
    if (cur.length && (size + s.length > maxChars || cur.length >= maxItems)) {
      batches.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(i);
    size += s.length;
  });
  if (cur.length) batches.push(cur);
  return batches;
}
