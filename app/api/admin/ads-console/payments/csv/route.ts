import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { isAdPaymentType, type AdPaymentCurrencyFilter, type AdPaymentRow } from "@/lib/admin/ads-console/c2/payments-model";
import { AD_PAYMENTS_MAX_WINDOW, loadAdPaymentsPage } from "@/lib/admin/ads-console/c2/payments-server";
import { adPaymentsCsv } from "@/lib/admin/ads-console/c2/payments-month";
import { C2_PAY_TYPE_LABEL, c2KindLabelKey } from "@/lib/admin/ads-console/c2/labels";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { translateBy } from "@/lib/i18n/translate-by";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 한 번에 읽는 행 (광고 연결 풀기 `in` 목록 길이를 짧게) */
const CHUNK = 200;

/**
 * GET /api/admin/ads-console/payments/csv — 결제·환불 내역 CSV 내려받기 (광고 설계 v4 6-9 · 읽기 전용).
 * 거름은 목록과 같다: currency(all·point·cash) · type · from·to(YYYY-MM-DD PHT) · lang(ko·en). 최대 2,000행(목록 창과 같음).
 */
export async function GET(req: NextRequest) {
  const gate = await requireAdminPermission("ads");
  if (!gate.ok) return gate.response;
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });

  const sp = req.nextUrl.searchParams;
  const cur = String(sp.get("currency") ?? "all").trim();
  const currency: AdPaymentCurrencyFilter = cur === "point" || cur === "cash" ? cur : "all";
  const typeRaw = String(sp.get("type") ?? "").trim();
  const type = isAdPaymentType(typeRaw) ? typeRaw : null;
  const day = (k: string) => {
    const v = String(sp.get(k) ?? "").trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
  };
  const lang = sp.get("lang") === "en" ? "en" : "ko";
  const tr = (key: Parameters<typeof translateBy>[1]) => translateBy(lang, key);

  try {
    const rows: AdPaymentRow[] = [];
    for (let offset = 0; offset < AD_PAYMENTS_MAX_WINDOW; offset += CHUNK) {
      const page = await loadAdPaymentsPage(sb, { currency, type, from: day("from"), to: day("to"), limit: CHUNK, offset });
      rows.push(...page.rows);
      if (offset + CHUNK >= page.total) break;
    }
    const csv = adPaymentsCsv(rows, {
      header: [
        tr("ads_console_c2_col_time"),
        tr("ads_console_col_class"),
        tr("ads_console_col_advertiser"),
        tr("ads_console_c2_col_currency"),
        tr("ads_console_c2_col_type"),
        tr("ads_console_c2_col_amount"),
        tr("ads_console_col_ad"),
        "ID",
      ],
      classOf: (s) => tr(s === "member" ? "ads_console_class_member" : "ads_console_class_store"),
      currencyOf: (c) => tr(c === "POINT" ? "ads_console_currency_point" : "ads_console_currency_cash"),
      typeOf: (ty) => tr(C2_PAY_TYPE_LABEL[ty]),
      kindOf: (k) => (k ? tr(c2KindLabelKey(k)) : ""),
      timeOf: (iso) => `${formatAdminManilaDateTime(iso)} PHT`,
    });
    const stamp = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="ad-payments-${stamp}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    console.error("[ads-console/payments/csv] read failed", (e as Error).message?.slice(0, 180));
    return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
  }
}
