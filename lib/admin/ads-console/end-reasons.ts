/**
 * 종료 사유 화면 값 → 기존 종료 함수의 귀책(fault) (impl-spec §3 · 설계 3절).
 * 운영 사유 = operator(남은 기간 환급) · 광고주 사유 = member(환급 0 — 기존 함수들이 받는 값: 상위노출·피드·배달 모두 member) ·
 * 정책 위반 = 제재 종료(별도 조치 `sanction_end`) · 기간 만료 = 자동이라 고르지 않는다.
 * 환급이 없는 운영 광고(무료)는 귀책 없음(none).
 */
import type { AdsConsoleAdvertiserClass, AdsConsoleEndReason } from "@/lib/admin/ads-console/types";

export type AdsConsoleEndFault = "operator" | "member" | "none";

export function adsConsoleEndFault(
  reason: AdsConsoleEndReason | null | undefined,
  advertiserClass: AdsConsoleAdvertiserClass
): AdsConsoleEndFault | null {
  if (advertiserClass === "operator") return "none";
  if (reason === "operator") return "operator";
  if (reason === "advertiser") return "member";
  return null;
}

export function isAdsConsoleEndReason(v: unknown): v is AdsConsoleEndReason {
  return v === "operator" || v === "advertiser" || v === "policy";
}
