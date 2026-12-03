import { describe, expect, it } from "vitest";
import { isIosPlayableSoundUrl } from "@/lib/notifications/ios-playable-sound-url";

describe("iPhone 이 변환할 수 있는 음원 주소", () => {
  it("mp3·wav·m4a·aac·caf·aiff → 가능, ogg·webm·확장자 없음·빈 값 → 불가", () => {
    for (const u of ["https://x/a.mp3", "https://x/a.WAV?t=1", "/sounds/n.m4a", "https://x/a.aac#f", "a.caf", "https://x/a.aif"]) {
      expect(isIosPlayableSoundUrl(u)).toBe(true);
    }
    for (const u of ["https://x/a.ogg", "https://x/a.webm?x=1", "https://x.y/a", "https://x.y/dir.v2/a", "", null, undefined]) {
      expect(isIosPlayableSoundUrl(u)).toBe(false);
    }
  });
});
