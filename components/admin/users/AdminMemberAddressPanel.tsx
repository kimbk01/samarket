"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { addressRecordFromUser, formatAddressFullText } from "@/lib/addresses/address-format";
import { AddressLines } from "@/components/addresses/AddressLines";
import type { UserAddressDTO } from "@/lib/addresses/user-address-types";
import { ADMIN_USERS_LITE_CARD } from "@/lib/ui/admin-users-lite-styles";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";

type AddressPayload = {
  profileAddress: {
    regionCode: string | null;
    regionName: string | null;
    lines: string[];
  };
  addresses: UserAddressDTO[];
};

export function AdminMemberAddressPanel({ userId }: { userId: string }) {
  const { t, safeT } = useI18n();
  const [state, setState] = useState<{ kind: "loading" } | { kind: "error" } | { kind: "ok"; data: AddressPayload }>({
    kind: "loading",
  });
  const empty = t("admin_users_empty_placeholder");

  useEffect(() => {
    let cancelled = false;
    setState({ kind: "loading" });
    (async () => {
      try {
        const res = await fetch(`/api/admin/users/${encodeURIComponent(userId)}/addresses`, {
          credentials: "include",
          cache: "no-store",
        });
        const data = (await res.json().catch(() => ({}))) as AddressPayload & { ok?: boolean };
        if (cancelled) return;
        if (!res.ok || data.ok === false) {
          setState({ kind: "error" });
          return;
        }
        setState({
          kind: "ok",
          data: {
            profileAddress: data.profileAddress,
            addresses: Array.isArray(data.addresses) ? data.addresses : [],
          },
        });
      } catch {
        if (!cancelled) setState({ kind: "error" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId]);

  if (state.kind === "loading") {
    return <div className={`${ADMIN_USERS_LITE_CARD} py-8 text-center text-sm text-sam-muted`}>{t("admin_users_detail_loading")}</div>;
  }
  if (state.kind === "error") {
    return (
      <div className={`${ADMIN_USERS_LITE_CARD} py-8 text-center text-sm font-semibold text-sam-danger`}>
        {safeT("admin_users_cc_metric_error")}
      </div>
    );
  }

  const { profileAddress, addresses } = state.data;
  const master = addresses.find((a) => a.isDefaultMaster) ?? null;
  const fmt = (value: string | null) => {
    if (!value) return empty;
    const time = new Date(value).getTime();
    if (!Number.isFinite(time)) return value;
    return formatAdminManilaDateTime(value);
  };

  return (
    <div className="space-y-3">
      <div className={`${ADMIN_USERS_LITE_CARD} p-3`}>
        <h3 className="text-[12px] font-bold uppercase tracking-wide text-sam-muted">
          {t("admin_users_col_region")}
        </h3>
        <p className="mt-1 text-[13px] font-medium text-sam-fg">{profileAddress.regionName || empty}</p>
      </div>
      <div className={`${ADMIN_USERS_LITE_CARD} p-3`}>
        <h3 className="text-[12px] font-bold uppercase tracking-wide text-sam-muted">
          {safeT("admin_users_cc_address_default")}
        </h3>
        {/* 대표 주소 = 전체 단계 (주소 단일 정의 2단계 D12) — 예전 프로필 칸·숫자 코드는 주소로 보이지 않는다 */}
        <div className="mt-1 text-[13px] font-medium text-sam-fg">
          {master && formatAddressFullText(addressRecordFromUser(master)) ? (
            <AddressLines record={addressRecordFromUser(master)} />
          ) : (
            <p>{empty}</p>
          )}
        </div>
      </div>
      {addresses.length === 0 ? (
        <div className={`${ADMIN_USERS_LITE_CARD} py-6 text-center text-sm text-sam-muted`}>
          {safeT("admin_users_cc_address_empty")}
        </div>
      ) : (
        addresses.map((addr) => (
          <div key={addr.id} className={`${ADMIN_USERS_LITE_CARD} p-4`}>
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-bold text-sam-fg">{addr.nickname || addr.labelType}</p>
              {addr.isDefaultMaster ? (
                <span className="rounded-full border border-sam-success bg-sam-success-soft px-2 py-0.5 text-[12px] font-semibold text-sam-success">
                  {safeT("admin_users_cc_address_default")}
                </span>
              ) : null}
            </div>
            <div className="mt-1 text-sm text-sam-fg">
              {formatAddressFullText(addressRecordFromUser(addr)) ? (
                <AddressLines record={addressRecordFromUser(addr)} />
              ) : (
                <p>{empty}</p>
              )}
            </div>
            <p className="mt-1 text-xs text-sam-muted">
              {addr.recipientName || empty} · {addr.phoneNumber || empty}
            </p>
            <p className="mt-1 text-xs text-sam-muted">
              {safeT("admin_users_lite_label_updated_at")}: {fmt(addr.updatedAt)}
            </p>
          </div>
        ))
      )}
    </div>
  );
}
