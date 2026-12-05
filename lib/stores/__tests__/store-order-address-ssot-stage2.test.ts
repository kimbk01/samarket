/**
 * 주소 단일 정의 2단계 — 매장·주문 주소 (설계 docs/audit/address-ssot-design-2026-12-06.md §2·§5·§8 배달·사장님)
 * 매장 행·주문 사본 칸 → formatAddress 하나로 지역/전체/한 줄 단계.
 */
import { describe, expect, it } from "vitest";
import {
  storeAddressEditFields,
  storeAddressRecord,
  storeFullAddressLines,
} from "@/lib/stores/store-location-label";
import { formatAddress } from "@/lib/addresses/address-format";
import { buildStoreOrderChatCardView } from "@/lib/store-order-chat/build-store-order-chat-card-view";
import { formatStoreOrderSummaryText } from "@/lib/stores/format-store-order-chat-summary";

const storeWithCode = {
  region: "Metro Manila",
  city: "Makati City",
  address_line1: "35 Garnet Rd, San Antonio",
  address_line2: "Unit 1204",
  barangay: "San Antonio",
  barangay_code: "1380300023",
  canonical_lgu_id: "1380300000",
};

const orderSnapshot = {
  delivery_lgu_id: "1380300000",
  delivery_city_name: "Makati City",
  delivery_barangay: "San Antonio",
  delivery_barangay_code: "1380300023",
  delivery_street: "35 Garnet Rd",
  delivery_place_name: "Aic Grande Tower",
  delivery_detail_address: "Unit 1204",
  /** 한 줄 사본은 칸 사본이 있으면 쓰지 않는다 */
  delivery_address_summary: "WRONG, SUMMARY, LINE",
  delivery_address_detail: "Unit 1204",
};

describe("매장 주소 — 지역·전체 단계", () => {
  it("지역 단계: 바랑가이 코드가 있으면 「바랑가이, 시」, 없으면 시만", () => {
    expect(formatAddress(storeAddressRecord(storeWithCode), "area")).toBe("San Antonio, Makati City");
    expect(formatAddress(storeAddressRecord({ ...storeWithCode, barangay_code: null }), "area")).toBe("Makati City");
  });

  it("시 코드 없는 예전 매장 행(오너 폼 region=시·city=동네)도 시 이름은 맞게", () => {
    const record = storeAddressRecord({ region: "Quezon City", city: "Diliman", address_line1: "Sct. Tuason Street" });
    expect(formatAddress(record, "area")).toBe("Quezon City");
  });

  it("전체 단계 3줄 — 픽업·영수증 줄", () => {
    expect(storeFullAddressLines(storeWithCode)).toEqual(["35 Garnet Rd", "San Antonio, Makati City", "Unit 1204"]);
  });

  it("사장님 입력칸 초기값 = 도로·세부 칸 그대로", () => {
    expect(storeAddressEditFields(storeWithCode)).toEqual({ street: "35 Garnet Rd", detail: "Unit 1204" });
  });
});

describe("주문 배달 주소 — 칸별 사본 (D9)", () => {
  it("주문 채팅 카드 = 전체 단계 3줄 (한 줄 사본을 쉼표로 다시 자르지 않음)", () => {
    const view = buildStoreOrderChatCardView({
      order: { ...orderSnapshot, fulfillment_type: "local_delivery", order_status: "pending" },
      language: "ko",
    });
    expect(view.addressLines).toEqual(["Aic Grande Tower", "35 Garnet Rd, San Antonio, Makati City", "Unit 1204"]);
  });

  it("주문 요약 글 = 한 줄 단계", () => {
    const text = formatStoreOrderSummaryText({ ...orderSnapshot, order_no: "A1" }, [], "ko");
    expect(text).toContain("Unit 1204, Aic Grande Tower, 35 Garnet Rd, San Antonio, Makati City");
    expect(text).not.toContain("WRONG");
  });

  it("칸 사본이 없는 예전 주문은 한 줄 사본으로", () => {
    const view = buildStoreOrderChatCardView({
      order: {
        fulfillment_type: "local_delivery",
        order_status: "pending",
        delivery_address_summary: "Sct. Tuason Street, Quezon City",
        delivery_address_detail: "2F",
      },
      language: "ko",
    });
    expect(view.addressLines.join(" | ")).toContain("Sct. Tuason Street");
    expect(view.addressLines).toContain("2F");
  });
});
