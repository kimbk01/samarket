/**
 * 어드민 재감사 v2 §2-12 — `admin_settings.store_delivery_alert_sound` 는 쓰기만 하고 앱이 읽지 않았다
 * (오너 주문 알림음은 SSOT 소리 매핑으로 재생 · `lib/business/store-order-alert-sound.ts`).
 * SSOT 저장 때 이 키로 미러 쓰기를 하지 않는다. 설정 행은 마이그레이션 20271204205000 이 지운다.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  EVENT_TO_ADMIN_SETTINGS_KEY,
  isLegacyKvMirrorEvent,
  mirrorNotificationSoundToLegacy,
} from "@/lib/notifications/notification-sound-legacy-mirror";

function fakeSb() {
  const writes: { table: string; row: unknown }[] = [];
  const sb = {
    from: (table: string) => {
      const b: Record<string, unknown> = {};
      for (const m of ["select", "eq"]) b[m] = () => b;
      b.maybeSingle = async () => ({ data: { file_url: "https://x.test/a.mp3", file_path: null }, error: null });
      b.upsert = async (row: unknown) => (writes.push({ table, row }), { error: null });
      b.update = (row: unknown) => (writes.push({ table, row }), { eq: async () => ({ error: null }) });
      return b;
    },
  };
  return { sb: sb as never, writes };
}

describe("오너 주문 알림음 쓰기 전용 미러 제거 (§2-12)", () => {
  it("어떤 이벤트도 store_delivery_alert_sound 로 미러하지 않는다", () => {
    expect(Object.values(EVENT_TO_ADMIN_SETTINGS_KEY)).not.toContain("store_delivery_alert_sound");
    for (const ev of ["delivery_order_created_owner", "delivery_order_cancelled_owner", "delivery_order_delayed_owner", "delivery_order_sold_out_owner"]) {
      expect(isLegacyKvMirrorEvent(ev)).toBe(false);
    }
    // 주문 매칭 채팅 키는 그대로(이 단계 범위 밖)
    expect(EVENT_TO_ADMIN_SETTINGS_KEY.delivery_order_match_chat).toBe("order_match_chat_alert_sound");
  });

  it("오너 주문 이벤트 저장 시 admin_settings 쓰기 0", async () => {
    const { sb, writes } = fakeSb();
    await mirrorNotificationSoundToLegacy(sb, [{ event_key: "delivery_order_created_owner", asset_id: "DIBAY-SND-030" }]);
    expect(writes.filter((w) => w.table === "admin_settings")).toEqual([]);
  });

  it("설정 행 삭제 마이그레이션", () => {
    const sql = readFileSync(join(process.cwd(), "supabase/migrations/20271204205000_drop_store_delivery_alert_sound_setting.sql"), "utf8");
    expect(sql).toMatch(/delete from public\.admin_settings\s+where key = 'store_delivery_alert_sound'/);
  });
});
