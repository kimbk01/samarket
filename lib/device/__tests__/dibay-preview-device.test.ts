import { afterEach, describe, expect, it, vi } from "vitest";
import {
  dibayHomePreviewFrameName,
  dibayPreviewDeviceClass,
  isDibayHomePreviewFrame,
  readDibayPreviewDevice,
} from "@/lib/device/dibay-preview-device";

function stubWindow(opts: { framed: boolean; name?: string; search?: string }) {
  const w: Record<string, unknown> = { name: opts.name ?? "", location: { search: opts.search ?? "" } };
  w.self = w;
  w.top = opts.framed ? {} : w;
  vi.stubGlobal("window", w);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("어드민 홈 미리보기 iframe 판정", () => {
  it("iframe 이름이 있으면 주소에서 homePreview 가 지워져도 미리보기다 (운영 12-05: 주소가 /home 으로 바뀜)", () => {
    stubWindow({ framed: true, name: dibayHomePreviewFrameName("phone"), search: "" });
    expect(isDibayHomePreviewFrame()).toBe(true);
    expect(readDibayPreviewDevice()).toBe("phone");
  });

  it("최상위 창은 이름·주소가 있어도 미리보기가 아니다", () => {
    stubWindow({ framed: false, name: dibayHomePreviewFrameName("pc"), search: "?homePreview=1&previewDevice=pc" });
    expect(isDibayHomePreviewFrame()).toBe(false);
    expect(readDibayPreviewDevice()).toBeNull();
  });

  it("이름이 없으면 주소 인자로 판정, 모르는 기기는 null", () => {
    stubWindow({ framed: true, search: "?homePreview=1&previewDevice=tablet" });
    expect(readDibayPreviewDevice()).toBe("tablet");
    stubWindow({ framed: true, search: "?homePreview=1&previewDevice=watch" });
    expect(isDibayHomePreviewFrame()).toBe(true);
    expect(readDibayPreviewDevice()).toBeNull();
    stubWindow({ framed: true, search: "" });
    expect(isDibayHomePreviewFrame()).toBe(false);
  });

  it("기기 → 기기 종류: 휴대폰 = 하단 탭 계열, PC = 세로 메뉴 계열", () => {
    expect(dibayPreviewDeviceClass("phone").deviceClass).toBe("PHONE_ANDROID");
    expect(dibayPreviewDeviceClass("tablet").deviceClass).toBe("TABLET_ANDROID");
    expect(dibayPreviewDeviceClass("pc").deviceClass).toBe("WEB_DESKTOP");
  });
});
