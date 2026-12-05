import { describe, expect, it } from "vitest";
import { meAddressesListFailureDetail } from "@/lib/addresses/user-address-api-error-i18n";
import { storeOrdersLoadFailureDetail } from "@/lib/mypage/my-store-orders-ui";

/** 네트워크 오류 안내 재감사 결함 4 — 실패 화면이 뜻 있는 이유(로그인 필요·설정 안 됨)를 버리지 않는다 */
const t = (k: string) => `T:${k}`;

describe("주소 목록 실패 설명 줄", () => {
  it("로그인 필요 등 뜻 있는 이유는 살린다", () => {
    expect(meAddressesListFailureDetail("T:addr_ui_list_err_login_required", t)).toBe("T:addr_ui_list_err_login_required");
  });
  it("일반 실패·연결 실패 문구는 null(표준 문구가 고름)", () => {
    expect(meAddressesListFailureDetail("T:addr_ui_list_err_network", t)).toBeNull();
    expect(meAddressesListFailureDetail("T:address_load_failed", t)).toBeNull();
    expect(meAddressesListFailureDetail("", t)).toBeNull();
  });
});

describe("매장 주문 실패 설명 줄", () => {
  it("설정 안 됨만 살리고 일반 실패는 null", () => {
    expect(storeOrdersLoadFailureDetail("mypage_comp_orders_supabase_unconfigured", t)).toBe(
      "T:mypage_comp_orders_supabase_unconfigured"
    );
    expect(storeOrdersLoadFailureDetail("mypage_oa_orders_load_failed", t)).toBeNull();
  });
});
