"use client";

import { useAdminToast } from "@/components/admin/ui/AdminToastHost";
import { parseAdminReason } from "@/lib/admin/operator-ux/admin-reason";
import { useAdminWriteGuard } from "@/components/admin/access/use-admin-route-access";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { formatAdminPhp } from "@/lib/admin/ui-standard/admin-format";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { SamarketThumbnail } from "@/components/common/SamarketThumbnail";
import { buildAdminGiftOpsHref } from "@/lib/gift-certificate/admin-gift-ops-tabs";
import { formatGiftAdminValidityLabel } from "@/lib/gift-certificate/format-gift-admin-validity";
import { Sam } from "@/lib/ui/css-vars";
import { adminOperatorErrorMessage } from "@/lib/admin/operator-ux/operator-labels";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminGuardedButton } from "@/components/admin/ui/AdminGuardedButton";

const TRACKING_API = "/api/admin/gift-certificates/tracking";

type InstanceRow = {
  id: string;
  publicGiftNumber: string;
  giftScope?: "STORE" | "PLATFORM";
  storeId: string | null;
  storeName: string;
  productId: string;
  productTitle: string;
  productImageUrl?: string | null;
  originalBuyerUserId: string;
  originalBuyerLabel: string;
  currentOwnerUserId: string;
  currentOwnerLabel: string;
  faceValue: number;
  purchasePrice: number;
  remainingBalance: number;
  status: string;
  purchasedAt: string;
  createdAt: string;
  validFrom?: string | null;
  validUntil?: string | null;
};

type TrackingDetail = {
  instance: InstanceRow;
  ownership: Array<{
    id: string;
    seq: number;
    eventType: string;
    fromLabel: string;
    toLabel: string;
    createdAt: string;
  }>;
  transfers: Array<{
    id: string;
    senderLabel: string;
    recipientLabel: string;
    status: string;
    offeredAt: string;
    resolvedAt: string | null;
    roomId: string | null;
    messageId: string | null;
  }>;
  redemptions: Array<{
    id: string;
    orderId: string;
    orderNo: string | null;
    orderStatus: string | null;
    redeemedStoreId?: string | null;
    redeemedStoreName?: string;
    usedAmount: number;
    platformFee: number;
    merchantNet: number;
    feeRate: number;
    reversed: boolean;
    createdAt: string;
    reversedAt: string | null;
    revenue: Array<{ id: string; entryType: string; amount: number; createdAt: string }>;
  }>;
  settlement?: {
    availableRevenue: number;
    cashOuts: Array<{
      id: string;
      amount: number;
      status: string;
      createdAt: string;
      paidAt: string | null;
    }>;
    conversions: Array<{
      id: string;
      amount: number;
      status: string;
      createdAt: string;
      approvedAt: string | null;
    }>;
  };
  recovery?: Array<{
    id: string;
    linkage: string;
    amountOriginal: number;
    amountRemaining: number;
    status: string;
  }>;
  promo?: {
    obligationAmount: number;
    ledgerEntries: Array<{ id: string; entryType: string; amount: number; createdAt: string }>;
  };
};

function dt(v: string | null | undefined): string {
  if (!v) return "—";
  try {
    return formatAdminManilaDateTime(v);
  } catch {
    return v;
  }
}

function formatValidity(from: string | null | undefined, until: string | null | undefined): string {
  return formatGiftAdminValidityLabel({
    validFrom: from,
    validUntil: until,
    noExpiryLabel: "—",
  });
}

function recognitionLabel(entries: { entryType: string }[], reversed: boolean): string {
  if (reversed) return "REVERSED";
  if (entries.some((e) => e.entryType === "REVENUE_AVAILABLE")) return "RECOGNIZED";
  return "PENDING";
}

function buildTrackingQuery(args: { q?: string; status?: string; id: string }): string {
  const qs = new URLSearchParams();
  if (args.q?.trim()) qs.set("q", args.q.trim());
  if (args.status?.trim()) qs.set("status", args.status.trim());
  qs.set("id", args.id.trim());
  return qs.toString();
}

export function AdminGiftInstanceDetailConsole({
  instanceId,
  listQ = "",
  listStatus = "",
  focus = "",
}: {
  instanceId: string;
  listQ?: string;
  listStatus?: string;
  focus?: string;
}) {
  const moneyGuard = useAdminWriteGuard("/admin/finance/money-actions");
  const { safeT, language } = useI18n();
  const [detail, setDetail] = useState<TrackingDetail | null>(null);
  const [state, setState] = useState<"loading" | "error" | "ready">("loading");
  const [actionBusy, setActionBusy] = useState(false);
  const toast = useAdminToast();
  const [reason, setReason] = useState("");
  const [adjustUntil, setAdjustUntil] = useState("");
  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);

  const backHref = buildAdminGiftOpsHref({
    tab: "instances",
    extra: { q: listQ.trim() || null, status: listStatus.trim() || null },
  });

  const load = useCallback(async () => {
    const trimmed = instanceId.trim();
    if (!trimmed) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++seqRef.current;

    setState("loading");
    const query = buildTrackingQuery({ q: listQ, status: listStatus, id: trimmed });

    try {
      const res = await fetch(`${TRACKING_API}?${query}`, {
        credentials: "include",
        cache: "no-store",
        signal: controller.signal,
      });
      if (seq !== seqRef.current) return;

      const json = (await res.json()) as {
        ok?: boolean;
        detail?: TrackingDetail | null;
      };
      if (!res.ok || !json.ok || !json.detail) {
        setDetail(null);
        setState("error");
        return;
      }

      setDetail(json.detail);
      setState("ready");
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      if (seq !== seqRef.current) return;
      setDetail(null);
      setState("error");
    }
  }, [instanceId, listQ, listStatus]);

  useEffect(() => {
    void load();
    return () => abortRef.current?.abort();
  }, [load]);

  const runCorrective = async (action: "suspend" | "resume" | "adjust_validity") => {
    /** 어드민 감사 2단계 PM1 — 돈이 오가는 처리 = 재무 권한. 없으면 확인창 전에 이유를 알리고 멈춘다(서버와 같은 판정) */
    if (!moneyGuard.allowed) return;
    // 재감사 v2 §4-1: 서버 돈 가드와 같은 사유 기준(2자 이상)
    if (actionBusy || parseAdminReason(reason) == null) {
      toast.error(
        safeT("gift_ops_corrective_reason_required")
      );
      return;
    }
    setActionBusy(true);
    try {
      const body: Record<string, unknown> = { action, reason: reason.trim() };
      if (action === "adjust_validity") {
        body.validUntil = adjustUntil.trim() || null;
      }
      const res = await fetch(
        `/api/admin/gift-certificates/instances/${encodeURIComponent(instanceId.trim())}/corrective`,
        {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      );
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        /** 원시 오류 코드 대신 운영 문구 (DEF-47 계열) */
        toast.error(
          adminOperatorErrorMessage(res.status === 403 ? "forbidden" : json.error || null, language !== "en")
        );
        return;
      }
      setReason("");
      setAdjustUntil("");
      await load();
    } catch {
      toast.error(adminOperatorErrorMessage("network_error", language !== "en"));
    } finally {
      setActionBusy(false);
    }
  };

  const row = detail?.instance;
  const redeemedGross = (detail?.redemptions ?? [])
    .filter((r) => !r.reversed)
    .reduce((sum, r) => sum + Math.max(0, r.usedAmount), 0);
  const focusRedemptionId = focus.startsWith("redemption:") ? focus.slice("redemption:".length) : "";

  const timeline = useMemo(() => {
    if (!detail) return [] as Array<{ id: string; at: string; kind: string; label: string; focus?: boolean }>;
    const items: Array<{ id: string; at: string; kind: string; label: string; focus?: boolean }> = [];
    const inst = detail.instance;
    if (inst.purchasedAt || inst.createdAt) {
      items.push({
        id: `issued:${inst.id}`,
        at: inst.purchasedAt || inst.createdAt,
        kind: "ISSUED",
        label: `ISSUED · ${formatAdminPhp(inst.faceValue)}`,
      });
    }
    for (const e of detail.ownership) {
      items.push({
        id: `own:${e.id}`,
        at: e.createdAt,
        kind: e.eventType || "OWNERSHIP",
        label: `${e.eventType}: ${e.fromLabel || "—"} → ${e.toLabel || "—"}`,
      });
    }
    for (const t of detail.transfers) {
      items.push({
        id: `xfer:${t.id}`,
        at: t.offeredAt,
        kind: "TRANSFER",
        label: `TRANSFER ${t.status}: ${t.senderLabel} → ${t.recipientLabel}`,
      });
    }
    for (const r of detail.redemptions) {
      items.push({
        id: `redeem:${r.id}`,
        at: r.createdAt,
        kind: "REDEMPTION",
        label: `REDEEM ${formatAdminPhp(r.usedAmount)} · ${recognitionLabel(r.revenue ?? [], r.reversed)}${
          r.orderNo ? ` · #${r.orderNo}` : ""
        }`,
        focus: focusRedemptionId === r.id,
      });
    }
    return items.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  }, [detail, focusRedemptionId]);

  if (state === "loading" && !detail) {
    return (
      <p className="text-sm text-sam-muted" data-admin-gift-instance-detail-loading="1">
        {safeT("gift_ops_instance_detail_loading")}
      </p>
    );
  }

  if (state === "error" || !row || !detail) {
    return (
      <div className="space-y-3" data-admin-gift-instance-detail-error="1">
        <Link href={backHref} className={`${Sam.btn.secondary} inline-flex min-h-[44px] items-center px-4 text-sm`}>
          ← {safeT("gift_ops_instance_back_list")}
        </Link>
        <p className="text-sm text-sam-danger">
          {safeT("gift_ops_instance_detail_error")}
        </p>
        <AdminActionButton type="button" variant="secondary" onClick={() => void load()}>
          {adminCta("refresh", language !== "en")}
        </AdminActionButton>
      </div>
    );
  }

  return (
    <section className="space-y-4" data-admin-gift-instance-detail="1" data-admin-gift-instance-id={row.id}>
      <Link
        href={backHref}
        className={`${Sam.btn.secondary} inline-flex min-h-[44px] items-center px-4 text-sm`}
        data-admin-gift-instance-back="1"
      >
        ← {safeT("gift_ops_instance_back_list")}
      </Link>

      <div
        className="flex flex-col gap-4 rounded-ui-rect border border-sam-border bg-sam-surface p-4 sm:flex-row"
        data-admin-gift-instance-header="1"
      >
        <div className="h-20 w-20 shrink-0 overflow-hidden rounded-ui-rect border border-sam-border bg-sam-app">
          {row.productImageUrl ? (
            <SamarketThumbnail roundedClassName="rounded-ui-rect"
              src={row.productImageUrl}
              alt=""
              fill
              className="relative h-full w-full"
              imageClassName="object-cover"
            />
          ) : (
            <div className="flex h-full items-center justify-center text-xs text-sam-muted">—</div>
          )}
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <p className="font-mono text-[16px] font-semibold">{row.publicGiftNumber || "—"}</p>
          <p className="text-sm font-semibold">{row.productTitle || "—"}</p>
          <p className="text-sm text-sam-muted">
            {row.giftScope === "PLATFORM"
              ? safeT("gift_ops_type_platform")
              : row.storeName || "—"}{" "}
            · {row.status}
          </p>
          {row.productId ? (
            <Link
              href={buildAdminGiftOpsHref({ tab: "products", extra: { id: row.productId } })}
              className="inline-block text-xs font-semibold text-sam-primary"
              data-admin-gift-cta-product-settings="1"
            >
              {safeT("gift_ops_cta_product_settings")}
            </Link>
          ) : null}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-admin-gift-instance-summary="1">
        {[
          {
            label: safeT("gift_ops_kpi_face"),
            value: formatAdminPhp(row.faceValue),
          },
          {
            label: safeT("gift_ops_kpi_remaining"),
            value: formatAdminPhp(row.remainingBalance),
          },
          {
            label: safeT("gift_ops_kpi_redeemed_gross"),
            value: formatAdminPhp(redeemedGross),
          },
          {
            label: safeT("gift_ops_field_validity"),
            value: formatValidity(row.validFrom, row.validUntil),
          },
        ].map((kpi) => (
          <div key={kpi.label} className="rounded-ui-rect border border-sam-border bg-sam-surface p-3">
            <p className="text-xs text-sam-muted">{kpi.label}</p>
            <p className="text-sm font-semibold tabular-nums break-words">{kpi.value}</p>
          </div>
        ))}
      </div>

      <div
        className="rounded-ui-rect border border-sam-border bg-sam-surface p-4 space-y-2 text-sm"
        data-admin-gift-instance-owner="1"
      >
        <h3 className="font-semibold">
          {safeT("gift_ops_sec_buyer_owner")}
        </h3>
        <p>
          {safeT("gift_ops_field_buyer")}: {row.originalBuyerLabel || "—"}
        </p>
        <p>
          {safeT("gift_ops_field_holder")}:{" "}
          {row.currentOwnerLabel || "—"}
        </p>
        <p className="text-xs text-sam-muted">
          {safeT("gift_ops_field_issued_at")}:{" "}
          {dt(row.purchasedAt || row.createdAt)} · ID: {row.id}
        </p>
      </div>

      <div
        className="rounded-ui-rect border border-sam-border bg-sam-surface p-4 space-y-3 text-sm"
        data-admin-gift-instance-timeline="1"
      >
        <h3 className="font-semibold">
          {safeT("gift_ops_sec_lifecycle_timeline")}
        </h3>
        {timeline.length === 0 ? (
          <p className="text-sam-muted">
            {safeT("gift_ops_timeline_empty")}
          </p>
        ) : (
          <ol className="relative space-y-0 border-l border-sam-border pl-4">
            {timeline.map((item) => (
              <li
                key={item.id}
                id={item.kind === "REDEMPTION" ? item.id.replace("redeem:", "redemption-") : undefined}
                className={[
                  "relative pb-4 last:pb-0",
                  item.focus ? "rounded-ui-rect bg-sam-app/80 ring-2 ring-sam-primary px-2 -ml-1" : "",
                ].join(" ")}
                data-focus-redemption={item.focus ? "1" : "0"}
              >
                <span className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full bg-sam-primary" />
                <p className="text-xs text-sam-muted">{dt(item.at)}</p>
                <p className="font-medium">{item.label}</p>
              </li>
            ))}
          </ol>
        )}
      </div>

      <div className="rounded-ui-rect border border-sam-border bg-sam-surface p-4 space-y-2 text-sm">
        <h3 className="font-semibold">
          {safeT("gift_ops_sec_balance")}
        </h3>
        <p className="tabular-nums">
          {safeT("gift_ops_kpi_remaining")}:{" "}
          {formatAdminPhp(row.remainingBalance)}
        </p>
      </div>

      <div className="rounded-ui-rect border border-sam-border bg-sam-surface p-4 space-y-2 text-sm">
        <h3 className="font-semibold">
          {safeT("gift_ops_sec_settlement")}
        </h3>
        {!detail.settlement && (detail.recovery ?? []).length === 0 ? (
          <p className="text-sam-muted">
            {safeT("gift_ops_settlement_empty")}
          </p>
        ) : (
          <>
            {detail.settlement ? (
              <p className="tabular-nums">
                {safeT("gift_ops_settlement_available")}
                : {formatAdminPhp(detail.settlement.availableRevenue)}
              </p>
            ) : null}
            {(detail.settlement?.cashOuts.length ?? 0) === 0 &&
            (detail.settlement?.conversions.length ?? 0) === 0 ? (
              <p className="text-xs text-sam-muted">
                {safeT("gift_ops_settlement_moves_empty")}
              </p>
            ) : (
              <ul className="space-y-1 text-xs">
                {(detail.settlement?.cashOuts ?? []).map((c) => (
                  <li key={c.id}>
                    {safeT("gift_ops_cash_out")}{" "}
                    {formatAdminPhp(c.amount)} · {c.status} · {dt(c.createdAt)}
                  </li>
                ))}
                {(detail.settlement?.conversions ?? []).map((c) => (
                  <li key={c.id}>
                    {safeT("gift_ops_store_cash")}{" "}
                    {formatAdminPhp(c.amount)} · {c.status} · {dt(c.createdAt)}
                  </li>
                ))}
              </ul>
            )}
            {(detail.recovery ?? []).length > 0 ? (
              <div className="mt-2">
                <p className="text-xs font-semibold">{safeT("gift_ops_recovery_section")}</p>
                <ul className="mt-1 space-y-1 text-xs">
                  {(detail.recovery ?? []).map((r) => (
                    <li key={r.id}>
                      {r.linkage} · {formatAdminPhp(r.amountRemaining)} / {formatAdminPhp(r.amountOriginal)} · {r.status}
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="text-xs text-sam-muted">
                {safeT("gift_ops_recovery_none")}
              </p>
            )}
          </>
        )}
      </div>
      <div className="rounded-ui-rect border border-sam-border bg-sam-surface p-4 space-y-3 text-sm">
        <h3 className="font-semibold">
          {safeT("gift_ops_sec_corrective")}
        </h3>
        <p className="text-xs text-sam-muted">
          {safeT("gift_ops_corrective_note")}
        </p>
        <label className="block space-y-1 text-sm">
          <span>{safeT("gift_ops_corrective_reason")}</span>
          <input
            className={Sam.input.base}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="…"
          />
        </label>
        <label className="block space-y-1 text-sm">
          <span>
            {safeT("gift_ops_corrective_valid_until")}
          </span>
          <input
            className={Sam.input.base}
            type="date"
            value={adjustUntil}
            onChange={(e) => setAdjustUntil(e.target.value)}
          />
        </label>
        <div className="flex flex-wrap gap-2">
          <AdminGuardedButton
            guardPath="/admin/finance/money-actions"
            type="button"
            variant="secondary"
            disabled={actionBusy}
            onClick={() => void runCorrective("suspend")}
          >
            {safeT("gift_ops_cta_suspend")}
          </AdminGuardedButton>
          <AdminGuardedButton
            guardPath="/admin/finance/money-actions"
            type="button"
            variant="secondary"
            disabled={actionBusy}
            onClick={() => void runCorrective("resume")}
          >
            {safeT("gift_ops_cta_resume_instance")}
          </AdminGuardedButton>
          <AdminGuardedButton
            guardPath="/admin/finance/money-actions"
            type="button"
            variant="secondary"
            disabled={actionBusy}
            onClick={() => void runCorrective("adjust_validity")}
          >
            {safeT("gift_ops_cta_adjust_validity")}
          </AdminGuardedButton>
        </div>
      </div>
    </section>
  );
}
