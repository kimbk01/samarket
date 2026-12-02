import "@/lib/i18n/admin-catalog";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { translate } from "@/lib/i18n/messages";
import {
  DELIVERY_RELEASE_GATE_MANUAL_CHECK_LABEL_KEYS,
  deliveryReleaseGateManualCheckLabel,
  isRetiredDeliveryReleaseGateManualCheck,
} from "@/lib/admin/delivery-release-gate/manual-check-labels";

describe("배달 출시 점검 수동 체크 이름 (감사 v3 5절 · 결정 6 = A안)", () => {
  it("key 5개는 한국어·영어 문구 · 개발 표기(POD·WS·E2E·signedUrl·paid·held) 없음", () => {
    for (const key of Object.values(DELIVERY_RELEASE_GATE_MANUAL_CHECK_LABEL_KEYS)) {
      for (const lang of ["ko", "en"] as const) {
        const text = translate(lang, key);
        expect(text, `${lang}:${key}`).not.toBe(key);
        expect(text).not.toMatch(/POD|payload|E2E|signedUrl|\bpaid\b|\bheld\b/);
      }
    }
  });

  it("모르는 key 는 DB label 로 대신한다", () => {
    const t = (k: Parameters<typeof translate>[1]) => translate("ko", k);
    expect(deliveryReleaseGateManualCheckLabel("unknown_key", "DB 이름", t)).toBe("DB 이름");
    expect(deliveryReleaseGateManualCheckLabel("pod_signed_url_expiry", "POD signedUrl", t)).toBe(
      translate("ko", "admin_delivery_gate_manual_pod_signed_url_expiry")
    );
  });

  it("폐지된 정산 지급 체크는 숨김 · API·화면이 같은 판정을 쓴다", () => {
    expect(isRetiredDeliveryReleaseGateManualCheck("settlement_paid_flow")).toBe(true);
    expect(isRetiredDeliveryReleaseGateManualCheck("refund_then_settlement_held")).toBe(false);
    const route = readFileSync(join(process.cwd(), "app/api/admin/delivery-release-gate/route.ts"), "utf8");
    const page = readFileSync(join(process.cwd(), "components/admin/system/AdminDeliveryReleaseGatePage.tsx"), "utf8");
    for (const src of [route, page]) {
      expect(src).toContain("isRetiredDeliveryReleaseGateManualCheck");
      expect(src).toContain("deliveryReleaseGateManualCheckLabel");
    }
  });
});
