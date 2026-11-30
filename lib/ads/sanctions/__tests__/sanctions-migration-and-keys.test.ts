/**
 * 마이그레이션 20271201120000 — 함수 본문 ASCII 만 · RLS 켬 · anon/authenticated 권한 없음 · service_role 전용 실행.
 * 오류 키 표 4곳(회원 상위노출·피드 배너 · 사장님 DIPICK · 사장님 팝업)이 ad_restricted 를 같은 문구로.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MESSAGES } from "@/lib/i18n/messages";
import { feedAdMemberErrorKey } from "@/lib/ads/feed-ad-member-error-key";
import { promotionPurchaseErrorKey } from "@/lib/points/promotion-purchase-error";
import { ownerAdErrorKey } from "@/lib/stores/advertising/owner-ad-error-copy";
import { ownerPopupErrorKey } from "@/lib/platform-popup/owner-popup-error-copy";
import { AD_SANCTION_REASON_CODES, AD_SANCTION_REASON_LABEL_KEY } from "@/lib/ads/sanctions/sanction-contract";

const SQL = readFileSync(
  path.join(process.cwd(), "supabase/migrations/20271201120000_ads_sanctions_restrictions.sql"),
  "utf8"
);

function functionBodies(sql: string): string[] {
  return [...sql.matchAll(/\$function\$([\s\S]*?)\$function\$/g)].map((m) => m[1]);
}

describe("마이그레이션 20271201120000_ads_sanctions_restrictions", () => {
  it("함수 5개 본문이 모두 ASCII 만 (매장 팝업 상품 가격 · 상한 트리거 포함)", () => {
    const bodies = functionBodies(SQL);
    expect(bodies).toHaveLength(5);
    for (const b of bodies) {
      expect(b.match(/[^\x00-\x7F]/g) ?? []).toEqual([]);
    }
  });

  it("표 2개 RLS 켬 · anon/authenticated 권한 회수", () => {
    for (const table of ["ad_advertiser_restrictions", "ad_sanction_events"]) {
      expect(SQL).toContain(`alter table public.${table} enable row level security;`);
      expect(SQL).toContain(`revoke all on table public.${table} from anon, authenticated;`);
    }
  });

  it("함수는 service_role 에만 실행 권한", () => {
    for (const sig of [
      "ad_advertiser_is_restricted(text, uuid)",
      "admin_ad_sanction_record(text, uuid, text, text, uuid, uuid, numeric)",
      "admin_platform_popup_owner_end_with_refund(uuid, uuid, text, text, boolean)",
    ]) {
      expect(SQL).toMatch(new RegExp(`revoke all on function public\\.${sig.replace(/[()]/g, "\\$&")}\\s+from public, anon, authenticated;`));
      expect(SQL).toMatch(new RegExp(`grant execute on function public\\.${sig.replace(/[()]/g, "\\$&")}\\s+to service_role;`));
    }
  });

  it("사유 코드 check = 계약 5개와 같다", () => {
    const list = AD_SANCTION_REASON_CODES.map((c) => `'${c}'`).join(", ");
    expect(SQL.split(`reason_code in (${list})`).length - 1).toBeGreaterThanOrEqual(2);
  });

  it("사장님 팝업 종료: 운영 사유만 환급 · 원장 키 1회 · 미리보기는 쓰기 없음", () => {
    const body = functionBodies(SQL)[2];
    expect(body).toContain("if v_fault = 'operator' and v_paid > 0 and v_period_known then");
    expect(body).toContain("'platform-popup-end-refund:'");
    expect(body.indexOf("if coalesce(p_preview, false) then")).toBeLessThan(body.indexOf("update public.platform_popup_campaigns"));
    expect(body).toContain("product_kind = 'platform_popup' and application_id = v_req.id");
  });
});

describe("ad_restricted 오류 키 (회원·사장님 화면 4곳)", () => {
  it("모두 ads_sanction_err_restricted · ko/en 문구 있음", () => {
    expect(feedAdMemberErrorKey("ad_restricted")).toBe("ads_sanction_err_restricted");
    expect(promotionPurchaseErrorKey({ error: "ad_restricted" })).toBe("ads_sanction_err_restricted");
    expect(ownerAdErrorKey("ad_restricted")).toBe("ads_sanction_err_restricted");
    expect(ownerPopupErrorKey("ad_restricted")).toBe("ads_sanction_err_restricted");
    expect(MESSAGES.ko.ads_sanction_err_restricted).toBeTruthy();
    expect(MESSAGES.en.ads_sanction_err_restricted).toBeTruthy();
  });

  it("사유 5개 문구 ko·en", () => {
    for (const c of AD_SANCTION_REASON_CODES) {
      expect(MESSAGES.ko[AD_SANCTION_REASON_LABEL_KEY[c]]).toBeTruthy();
      expect(MESSAGES.en[AD_SANCTION_REASON_LABEL_KEY[c]]).toBeTruthy();
    }
  });
});
