import { describe, expect, it } from "vitest";
import { lguLocationRowIdClient } from "@/lib/neighborhood/lgu-location-row-id.client";
import { deterministicUuid } from "@/lib/server/deterministic-uuid";

describe("브라우저 LGU 행 id = 서버 결정적 uuid", () => {
  it.each(["1381300000", "0722170000", "KR:11110"])("%s", async (lgu) => {
    expect(await lguLocationRowIdClient(lgu)).toBe(deterministicUuid("samarket_neighborhood_location", `lgu:${lgu}:`));
  });
});
