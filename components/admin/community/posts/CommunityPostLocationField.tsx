"use client";

/**
 * 정보 공유 어드민 글 「동네」 칸 (설계 §4-3 C2 · 시안 §4-5). 회원 글쓰기·앱 「보는 동네」와 같은 전국 시/군 LGU 검색
 * (`TradeLocationNationalPicker`)으로 고르고, 서버는 같은 LGU 저장값(location_id·region_label)으로 저장한다.
 */
import { useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { TradeLocationNationalPicker } from "@/components/trade/TradeLocationNationalPicker";
import { addressRecordFromRegion, formatAddress } from "@/lib/addresses/address-format";

export type CommunityPostLocationPick = { lguId: string; name: string };

/**
 * 고른 동네가 지금 저장된 동네와 다른가 — 서버가 저장할 이름(공개 단계 `formatAddress(record, "public")`)과 region_label 비교.
 * 같은 동네를 다시 골랐으면 저장 버튼을 켜지 않는다 (3단계 재감사 9).
 */
export function isCommunityPostLocationPickChanged(pick: CommunityPostLocationPick | null, currentLabel: string | null | undefined): boolean {
  if (!pick) return false;
  const next = formatAddress(addressRecordFromRegion({ cityLguId: pick.lguId }), "public") ?? pick.name;
  return next.trim() !== String(currentLabel ?? "").trim();
}

export function CommunityPostLocationField({
  currentLabel,
  picked,
  onPick,
  onClear,
  disabled,
}: {
  /** 지금 저장된 동네 이름 (region_label) — 없으면 「고르지 않음」 */
  currentLabel: string | null;
  picked: CommunityPostLocationPick | null;
  onPick: (pick: CommunityPostLocationPick) => void;
  /** 고른 값 지우기 (새로 고른 것만 — 저장된 값으로 돌아감) */
  onClear?: () => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const label = picked?.name ?? currentLabel ?? t("admin_info_share_e_location_none");

  return (
    <div className="space-y-1" data-community-post-location="1">
      <span className="text-[12px] font-medium text-sam-muted">{t("admin_info_share_e_location_label")}</span>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] text-sam-fg">{label}</span>
        <AdminActionButton variant="secondary" size="sm" disabled={disabled} onClick={() => setOpen((v) => !v)}>
          {open ? t("admin_info_share_e_location_close") : t("admin_info_share_e_location_change")}
        </AdminActionButton>
        {picked && onClear ? (
          <AdminActionButton variant="ghost" size="sm" disabled={disabled} onClick={onClear}>
            {t("admin_info_share_e_location_clear")}
          </AdminActionButton>
        ) : null}
      </div>
      {open && !disabled ? (
        <div className="flex h-[22rem] flex-col overflow-hidden rounded-ui-rect border border-sam-border bg-sam-surface">
          <TradeLocationNationalPicker
            selectedCanonicalId={picked?.lguId ?? null}
            onBack={() => setOpen(false)}
            onSelect={(hit) => {
              onPick({ lguId: hit.canonicalId, name: hit.displayName });
              setOpen(false);
            }}
          />
        </div>
      ) : null}
    </div>
  );
}
