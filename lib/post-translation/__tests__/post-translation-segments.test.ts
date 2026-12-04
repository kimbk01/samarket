import { describe, expect, it } from "vitest";
import type { ImportedContentBlock } from "@/lib/community/imported-content-blocks";
import {
  batchSegments,
  decodeRuns,
  encodeRuns,
  planPostTranslation,
  protectInline,
  restoreInline,
  splitLongText,
} from "@/lib/post-translation/post-translation-segments";

/** 가짜 번역 — 자리표·서식 표시는 그대로 두고 글자만 대문자로 */
const fakeTranslate = (segments: readonly string[]) =>
  segments.map((s) =>
    s.replace(
      /(\[\[\d+\]\]|<\/?(?:b|i|a\d+)>)|([^[<]+)/g,
      (_m, keep, text) => keep ?? text.toUpperCase()
    )
  );

describe("자리표(주소·사진 표시)", () => {
  it("주소·사진 표시를 [[n]] 으로 바꾸고 되돌린다", () => {
    const { encoded, tokens } = protectInline(
      "see ![](https://a.ph/x.jpg) and https://b.ph/p?q=1 now"
    );
    expect(encoded).toBe("see [[0]] and [[1]] now");
    expect(restoreInline("SEE [[0]] AND [[1]] NOW", tokens)).toBe(
      "SEE ![](https://a.ph/x.jpg) AND https://b.ph/p?q=1 NOW"
    );
  });

  it("자리표가 빠지거나 겹치거나 없는 번호면 null", () => {
    const tokens = ["https://a.ph", "https://b.ph"];
    expect(restoreInline("only [[0]]", tokens)).toBeNull();
    expect(restoreInline("[[0]] [[0]] [[1]]", tokens)).toBeNull();
    expect(restoreInline("[[0]] [[1]] [[2]]", tokens)).toBeNull();
  });
});

describe("서식 표시(runs)", () => {
  it("굵게·기울임·링크를 표시로 보내고 같은 runs 로 되돌린다", () => {
    const runs = [
      { text: "Hello " },
      { text: "bold", b: true as const },
      { text: " link", href: "https://x.ph" },
    ];
    const enc = encodeRuns(runs)!;
    expect(enc.encoded).toBe("Hello <b>bold</b><a0> link</a0>");
    expect(decodeRuns(enc.encoded, enc.hrefs)).toEqual(runs);
  });

  it("번역 뒤 순서가 바뀌어도 표시 위치대로 서식이 붙는다", () => {
    expect(
      decodeRuns("<a0>링크</a0> 그리고 <b>굵게</b>", ["https://x.ph"])
    ).toEqual([
      { text: "링크", href: "https://x.ph" },
      { text: " 그리고 " },
      { text: "굵게", b: true },
    ]);
  });

  it("짝이 안 맞거나 없는 링크 번호면 null", () => {
    expect(decodeRuns("<b>open", [])).toBeNull();
    expect(decodeRuns("<b>x</i>", [])).toBeNull();
    expect(decodeRuns("<a3>x</a3>", ["https://x.ph"])).toBeNull();
  });

  it("사용자 글에 이미 같은 표시 글자가 있으면 서식 없이 보낸다(null)", () => {
    expect(encodeRuns([{ text: "use <b> tag" }])).toBeNull();
  });
});

describe("splitLongText", () => {
  it("문장 끝에서 나누고 이어 붙이면 원문과 같다", () => {
    const text = Array.from(
      { length: 200 },
      (_, i) => `Sentence number ${i} is here.`
    ).join(" ");
    const parts = splitLongText(text, 500);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((p) => p.length <= 500)).toBe(true);
    expect(parts.join("")).toBe(text);
  });
});

describe("planPostTranslation — 평문 글(마켓)", () => {
  it("제목·본문 줄 단위로 보내고 같은 줄 모양으로 되돌린다", () => {
    const plan = planPostTranslation({
      title: "iPhone for sale",
      content: "Good condition\n\nMeet at https://maps.ph/x\n🔥🔥",
      contentBlocks: null,
    });
    expect(plan.segments).toEqual([
      "iPhone for sale",
      "Good condition",
      "Meet at [[0]]",
    ]);
    const { payload, fallbackCount } = plan.build(fakeTranslate(plan.segments));
    expect(fallbackCount).toBe(0);
    expect(payload.title).toBe("IPHONE FOR SALE");
    expect(payload.content).toBe(
      "GOOD CONDITION\n\nMEET AT https://maps.ph/x\n🔥🔥"
    );
    expect(payload.contentBlocks).toBeNull();
  });

  it("마켓 덧붙이기 머리글 줄은 보내지 않고 그대로 둔다(화면이 언어별로 바꿈)", () => {
    const plan = planPostTranslation({
      title: "Bike",
      content: "Still available\n\n[추가 안내]\nPrice dropped",
      contentBlocks: null,
    });
    expect(plan.segments).toEqual(["Bike", "Still available", "Price dropped"]);
    expect(plan.build(fakeTranslate(plan.segments)).payload.content).toBe(
      "STILL AVAILABLE\n\n[추가 안내]\nPRICE DROPPED"
    );
  });

  it("가져온 글의 출처 안내 줄은 보내지 않는다", () => {
    const plan = planPostTranslation({
      title: "News",
      content: "Body line\n출처: Rappler https://rappler.com/a",
      contentBlocks: null,
    });
    expect(plan.segments).toEqual(["News", "Body line"]);
  });

  it("자리표가 깨진 조각은 원문을 쓰고 개수를 센다", () => {
    const plan = planPostTranslation({
      title: "Title",
      content: "Visit https://a.ph today",
      contentBlocks: null,
    });
    const { payload, fallbackCount } = plan.build(["TITLE", "VISIT TODAY"]);
    expect(fallbackCount).toBe(1);
    expect(payload.content).toBe("Visit https://a.ph today");
  });

  it("번역 결과가 모자라면 그 조각은 원문", () => {
    const plan = planPostTranslation({
      title: "Title",
      content: "Line",
      contentBlocks: null,
    });
    const { payload, fallbackCount } = plan.build(["TITLE"]);
    expect(payload).toMatchObject({ title: "TITLE", content: "Line" });
    expect(fallbackCount).toBe(1);
  });
});

describe("planPostTranslation — 서식 글(정보 공유)", () => {
  const blocks: ImportedContentBlock[] = [
    { t: "h", level: 2, text: "Heading" },
    {
      t: "p",
      text: "Hello bold",
      runs: [{ text: "Hello " }, { text: "bold", b: true }],
    },
    { t: "ul", items: ["one", "two"] },
    { t: "table", rows: [["Name", "₱100"]], header: true },
    { t: "img", url: "https://img.ph/a.jpg", alt: null, caption: "A photo" },
    { t: "link", href: "https://x.ph", text: "Read more" },
    { t: "link", href: "https://src.ph", text: "출처: Rappler" },
  ];

  it("블록 종류·순서·사진·링크 주소는 그대로, 글자만 바꾼다", () => {
    const plan = planPostTranslation({
      title: "T",
      content: "ignored",
      contentBlocks: blocks,
    });
    expect(plan.segments).toEqual([
      "T",
      "Heading",
      "Hello <b>bold</b>",
      "one",
      "two",
      "Name",
      "A photo",
      "Read more",
    ]);
    const { payload, fallbackCount } = plan.build(fakeTranslate(plan.segments));
    expect(fallbackCount).toBe(0);
    const out = payload.contentBlocks!;
    expect(out.map((b) => b.t)).toEqual(blocks.map((b) => b.t));
    expect(out[0]).toEqual({ t: "h", level: 2, text: "HEADING" });
    expect(out[1]).toEqual({
      t: "p",
      text: "HELLO BOLD",
      runs: [{ text: "HELLO " }, { text: "BOLD", b: true }],
    });
    expect(out[2]).toEqual({ t: "ul", items: ["ONE", "TWO"] });
    expect(out[3]).toEqual({
      t: "table",
      rows: [["NAME", "₱100"]],
      header: true,
    });
    expect(out[4]).toEqual({
      t: "img",
      url: "https://img.ph/a.jpg",
      alt: null,
      caption: "A PHOTO",
    });
    expect(out[5]).toEqual({
      t: "link",
      href: "https://x.ph",
      text: "READ MORE",
    });
    expect(out[6]).toEqual(blocks[6]);
    expect(payload.content).toContain("HELLO BOLD");
    // 원본 블록은 바뀌지 않는다
    expect(blocks[0]).toEqual({ t: "h", level: 2, text: "Heading" });
  });

  it("서식 표시가 깨져 오면 서식 없이 번역 글자만 쓴다", () => {
    const plan = planPostTranslation({
      title: "T",
      content: "",
      contentBlocks: [
        {
          t: "p",
          text: "Hello bold",
          runs: [{ text: "Hello " }, { text: "bold", b: true }],
        },
      ],
    });
    const { payload } = plan.build(["T", "HELLO <b>BOLD"]);
    expect(payload.contentBlocks![0]).toEqual({ t: "p", text: "HELLO BOLD" });
  });
});

describe("batchSegments", () => {
  it("글자 수·개수 상한 안에서 순서대로 묶는다", () => {
    const segs = ["a".repeat(2000), "b".repeat(2000), "c", "d"];
    expect(batchSegments(segs, 3500, 60)).toEqual([[0], [1, 2, 3]]);
    expect(batchSegments(["x", "y", "z"], 3500, 2)).toEqual([[0, 1], [2]]);
  });
});
