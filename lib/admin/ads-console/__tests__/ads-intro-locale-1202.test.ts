/**
 * 광고 감사 2026-12-01 §2 (인트로) — 콘솔 「노출 중」이 소재 언어를 보지 않던 결함 실패 재현.
 * 운영 12-02: 진행 중 인트로 1개 = ko → 영어 사용자에게는 안 나오는데 콘솔은 그냥 「노출 중」.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { attachAdsConsoleIntroLocales } from "@/lib/admin/ads-console/server/list-intro-locales";
import { adsConsoleIntroLocaleNoteKey } from "@/lib/admin/ads-console/intro-locale-note";
import { launchIntroPoolForDevice } from "@/lib/launch-intro/pool";
import { translate } from "@/lib/i18n/messages";

function sbWith(rows: { id: string; locale: string | null }[]) {
  const from = vi.fn(() => ({ select: () => ({ in: () => Promise.resolve({ data: rows, error: null }) }) }));
  return { sb: { from } as never, from };
}
const row = (kind: string, id: string, status = "live") => ({ kind, id, status }) as never;

describe("인트로 언어 — 콘솔 「앱에 나오나」", () => {
  it("앱 규칙: ko 소재는 영어 기기에 안 간다 (콘솔 문구의 근거)", () => {
    const pool = { enabled: true, showOnOsRestore: false, revision: "r", entries: [{ id: "a", locale: "ko" }] } as never;
    expect(launchIntroPoolForDevice(pool, { platform: "android", build: 999, language: "en" }).entries).toHaveLength(0);
    expect(launchIntroPoolForDevice(pool, { platform: "android", build: 999, language: "ko" }).entries).toHaveLength(1);
  });

  it("인트로 행에 소재 언어를 붙인다 · 모든 언어 = null · 다른 종류는 조회 안 함", async () => {
    const { sb, from } = sbWith([
      { id: "i1", locale: "ko" },
      { id: "i2", locale: "all" },
      { id: "i3", locale: "en" },
    ]);
    const out = (await attachAdsConsoleIntroLocales(sb, [row("intro", "i1"), row("intro", "i2"), row("intro", "i3"), row("popup_admin", "p1")])) as unknown as {
      id: string;
      introLocale?: string | null;
    }[];
    expect(out.map((r) => r.introLocale)).toEqual(["ko", null, "en", undefined]);
    expect(from).toHaveBeenCalledTimes(1);
    const none = sbWith([]);
    await attachAdsConsoleIntroLocales(none.sb, [row("popup_admin", "p1")]);
    expect(none.from).not.toHaveBeenCalled();
  });

  it("노출 중·예약 언어 한정 인트로만 문구 — 예전: 문구 없이 「노출 중」", () => {
    expect(adsConsoleIntroLocaleNoteKey({ kind: "intro", status: "live", introLocale: "ko" })).toBe("ads_console_intro_locale_only_ko");
    expect(adsConsoleIntroLocaleNoteKey({ kind: "intro", status: "scheduled", introLocale: "en" })).toBe("ads_console_intro_locale_only_en");
    expect(adsConsoleIntroLocaleNoteKey({ kind: "intro", status: "live", introLocale: null })).toBeNull();
    expect(adsConsoleIntroLocaleNoteKey({ kind: "intro", status: "ended", introLocale: "ko" })).toBeNull();
    expect(adsConsoleIntroLocaleNoteKey({ kind: "popup_admin", status: "live", introLocale: "ko" })).toBeNull();
    expect(translate("ko", "ads_console_intro_locale_only_ko")).toContain("한국어");
    expect(translate("en", "ads_console_intro_locale_only_ko")).toContain("Korean");
  });

  it("목록 그림 칸 조회가 소재 언어도 붙인다 (조회 1번)", async () => {
    const { attachAdsConsoleThumbnails } = await import("@/lib/admin/ads-console/server/list-thumbnails");
    const from = vi.fn(() => ({ select: () => ({ in: () => Promise.resolve({ data: [{ id: "i1", image_path: null, locale: "ko" }], error: null }) }) }));
    const sb = { from, storage: { from: () => ({ getPublicUrl: () => ({ data: { publicUrl: "u" } }) }) } } as never;
    const out = (await attachAdsConsoleThumbnails(sb, [{ kind: "intro", id: "i1", imageUrl: null } as never])) as unknown as { introLocale?: string | null }[];
    expect(out[0]!.introLocale).toBe("ko");
    expect(from).toHaveBeenCalledTimes(1);
  });

  it("자리·순서 화면 인트로에도 같은 문구 (재감사 지적)", async () => {
    const { adsConsoleIntroLocaleNoteKey: note } = await import("@/lib/admin/ads-console/intro-locale-note");
    expect(note({ kind: "intro", status: "live", introLocale: "ko" })).toBe("ads_console_intro_locale_only_ko");
  });

  it("목록·상세·자리 화면이 같은 함수를 쓴다 (구조 확인)", () => {
    const read = (f: string) => readFileSync(join(process.cwd(), f), "utf8");
    expect(read("lib/admin/ads-console/server/list-thumbnails.ts")).toContain('select("id, image_path, locale")'); // 목록 = 그림 칸 조회 1번에서
    expect(read("lib/admin/ads-console/placements/server/load-placements.ts")).toContain("locale: r.locale");
    expect(read("app/api/admin/ads-console/item/route.ts")).toContain("attachAdsConsoleIntroLocales(");
    expect(read("components/admin/ads-console/AdsConsoleListPage.tsx")).toContain("adsConsoleIntroLocaleNoteKey(r)");
    expect(read("components/admin/ads-console/AdsConsoleDetailPage.tsx")).toContain("adsConsoleIntroLocaleNoteKey(row)");
    expect(read("components/admin/ads-console/placements/AdsConsolePlacementsView.tsx")).toContain("adsConsoleIntroLocaleNoteKey(item)");
  });
});
