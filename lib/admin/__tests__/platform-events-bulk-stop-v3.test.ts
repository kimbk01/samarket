/** 재감사 2026-12-02: 일괄 「노출 중지」 대상 = 노출 중·예약만 (그 밖의 행은 건너뜀) */
import { describe, expect, it } from "vitest";
import { isBulkStoppableEvent } from "@/components/admin/platform-events/AdminPlatformEventsListClient";

const day = 86_400_000;
const iso = (ms: number) => new Date(Date.now() + ms).toISOString();

describe("일괄 노출 중지 대상", () => {
  it("노출 중·예약만 보낸다", () => {
    expect(isBulkStoppableEvent({ status: "published", startsAt: iso(-day), endsAt: iso(day), archivedAt: null })).toBe(true);
    expect(isBulkStoppableEvent({ status: "published", startsAt: iso(day), endsAt: iso(2 * day), archivedAt: null })).toBe(true);
  });
  it("초안·일시중지·종료·보관·모르는 행은 건너뛴다", () => {
    expect(isBulkStoppableEvent({ status: "draft", startsAt: null, endsAt: null, archivedAt: null })).toBe(false);
    expect(isBulkStoppableEvent({ status: "unpublished", startsAt: null, endsAt: null, archivedAt: null })).toBe(false);
    expect(isBulkStoppableEvent({ status: "published", startsAt: iso(-2 * day), endsAt: iso(-day), archivedAt: null })).toBe(false);
    expect(isBulkStoppableEvent({ status: "published", startsAt: iso(-day), endsAt: iso(day), archivedAt: iso(-1000) })).toBe(false);
    expect(isBulkStoppableEvent(undefined)).toBe(false);
  });
});
