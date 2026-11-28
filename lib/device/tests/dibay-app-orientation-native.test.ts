import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { setRouteMode } = vi.hoisted(() => ({ setRouteMode: vi.fn() }));
let shell: "android" | "ios" | null = null;

vi.mock("@capacitor/core", () => ({
  registerPlugin: () => ({ setRouteMode }),
}));

vi.mock("@/lib/platform/capacitor-native", () => ({
  resolveCapacitorShellPlatform: () => shell,
}));

import {
  DIBAY_APP_ORIENTATION_PLUGIN_ID,
  setDibayAppRouteOrientationMode,
} from "@/lib/device/dibay-app-orientation-native";

type GlobalWithWindow = { window?: unknown };

function setWindow(headers?: Array<{ name: string }>) {
  (globalThis as GlobalWithWindow).window = headers ? { Capacitor: { PluginHeaders: headers } } : {};
}

beforeEach(() => {
  setRouteMode.mockReset();
  setRouteMode.mockResolvedValue({});
  shell = null;
  setWindow();
});

afterEach(() => {
  delete (globalThis as GlobalWithWindow).window;
});

describe("setDibayAppRouteOrientationMode", () => {
  it("web (no Capacitor shell) → no-op", async () => {
    await expect(setDibayAppRouteOrientationMode("ADMIN_LANDSCAPE")).resolves.toBe(false);
    expect(setRouteMode).not.toHaveBeenCalled();
  });

  it("old binary whose plugin headers lack DibayAppOrientation → no-op", async () => {
    shell = "android";
    setWindow([{ name: "DibayDeviceClass" }]);
    await expect(setDibayAppRouteOrientationMode("ADMIN_LANDSCAPE")).resolves.toBe(false);
    expect(setRouteMode).not.toHaveBeenCalled();
  });

  it("plugin present → sends wire mode", async () => {
    shell = "ios";
    setWindow([{ name: DIBAY_APP_ORIENTATION_PLUGIN_ID }]);
    await expect(setDibayAppRouteOrientationMode("ADMIN_LANDSCAPE")).resolves.toBe(true);
    expect(setRouteMode).toHaveBeenCalledWith({ mode: "admin" });
    await setDibayAppRouteOrientationMode("DEFAULT");
    expect(setRouteMode).toHaveBeenLastCalledWith({ mode: "default" });
  });

  it("plugin rejects (UNIMPLEMENTED) → swallowed", async () => {
    shell = "android";
    setRouteMode.mockRejectedValue(new Error("not implemented"));
    await expect(setDibayAppRouteOrientationMode("ADMIN_LANDSCAPE")).resolves.toBe(false);
  });
});
