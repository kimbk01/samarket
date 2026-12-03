"use client";

import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { SanctionLedgerSource } from "@/lib/admin-reports/admin-sanction-ledger-query";
import { formatSanctionLedgerAction } from "@/lib/admin-reports/sanction-ledger-action-label";

/**
 * 제재 기록 「처리」 칸 — 제재 기록 화면·회원 상세 「제재」 탭 공용 (어드민 감사 5단계 재감사).
 * 번역하지 못한 코드는 본문(「기타 처리」 등) 옆에 작게만 보인다.
 */
export function SanctionLedgerActionLabel({ source, code }: { source: SanctionLedgerSource | undefined; code: string }) {
  const { t } = useI18n();
  const { text, unknownCode } = formatSanctionLedgerAction(t, source, code);
  return (
    <span data-sanction-action={code}>
      {text}
      {unknownCode ? <span className="ml-1 sam-text-helper text-sam-muted">({unknownCode})</span> : null}
    </span>
  );
}
