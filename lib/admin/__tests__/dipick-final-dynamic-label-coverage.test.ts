/**
 * DIPICK 최종 감사 재발 방지 (Owner 「구현 진행」 2026-12-03) — 운영 기록에서 오는 글자도 이름표가 있어야 한다.
 * 지난 감사는 고정 문구만 봐서 「기타 기록 (store_commission.refund_approve)」 를 놓쳤다.
 * 이 시험은 ① 코드가 audit_logs 에 쓰는 기록 종류 글자 전부 ② 운영 DB 에서 확인한 기록 종류(2026-12-02 읽기 조회)
 * ③ 관리자 매장 명령·일괄 명령 전부가 화면 이름표를 갖는지 고정한다. 새 기록 종류를 쓰면서 이름표를 빠뜨리면 실패한다.
 */
import "@/lib/i18n/admin-catalog";
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { mapAuditAction } from "@/lib/admin-business/store-audit-action-labels";
import { describeStoreOrderAudit } from "@/lib/admin/store-orders/admin-store-order-audit-labels";
import { ADMIN_STORE_PATCH_COMMANDS } from "@/lib/admin-business/admin-store-patch-commands";
import { ADMIN_STORE_BULK_ACTIONS } from "@/lib/admin-business/admin-store-bulk";
import { translate } from "@/lib/i18n/messages";

const ROOT = process.cwd();

function walk(dir: string, out: string[]): void {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "__tests__" || name.startsWith(".")) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) out.push(p);
  }
}

/** 코드가 쓰는 기록 종류 글자 (store. · store_order. · store_commission. · payment.webhook.) */
function codeWrittenActions(): string[] {
  const files: string[] = [];
  walk(join(ROOT, "app"), files);
  walk(join(ROOT, "lib"), files);
  const found = new Set<string>();
  const re = /action:\s*["'`]((?:store|store_order|store_commission|payment\.webhook)\.[a-z_][a-z0-9_.]*)["'`]/g;
  for (const f of files) {
    const src = readFileSync(f, "utf8");
    for (const m of src.matchAll(re)) found.add(m[1]!);
  }
  return [...found].sort();
}

/** 운영 audit_logs (actor admin, target store/store_order) 에서 확인한 값 — 2026-12-02 읽기 전용 조회 */
const PRODUCTION_ACTIONS = [
  "store.sample.image_upload", "store.sample.product_create", "store.sample.menu_section_create", "store.sample.create",
  "store.sample.profile_update", "store.sample.bulk_show", "store.set_delivery_radius", "store.sample.operations_update",
  "store.set_store_kind", "store.set_store_visible", "store.set_store_location", "store.approve_store", "store.delivery_menus",
  "store.admin_operational_notice", "store.approve_sales", "store.set_delivery_flags", "store.set_store_taxonomy",
  "store.set_admin_memo", "store.suspend_store", "store.resume_store", "store.set_business_hours",
  "store_order.admin_complete_refund", "store_order.admin_set_refund_requested", "store_order.admin_force_cancel",
  "store_commission.refund_approve",
] as const;

const ORDER_TARGET = /^(store_order|store_commission|payment\.webhook)\./;
const storeOther = translate("ko", "admin_dfb_audit_other_record");

function assertLabelled(action: string): void {
  if (ORDER_TARGET.test(action)) {
    const v = describeStoreOrderAudit({ action }, true);
    expect(v.known, `주문 기록 이름표 없음: ${action} → ${v.label}`).toBe(true);
  } else {
    const label = mapAuditAction(action, true);
    expect(label, `매장 기록 이름표 없음: ${action}`).not.toBe(storeOther);
  }
}

describe("DIPICK 동적 글자 — 기록 종류 이름표 누락 0", () => {
  it("코드가 쓰는 기록 종류 전부 이름표가 있다", () => {
    const actions = codeWrittenActions();
    expect(actions.length).toBeGreaterThanOrEqual(30);
    for (const a of actions) assertLabelled(a);
  });
  it("운영에서 확인한 기록 종류 전부 이름표가 있다", () => {
    for (const a of PRODUCTION_ACTIONS) assertLabelled(a);
  });
  it("관리자 매장 명령(store.${action})·일괄 명령(store.bulk.${action}) 전부 이름표가 있다", () => {
    for (const a of Object.keys(ADMIN_STORE_PATCH_COMMANDS)) assertLabelled(`store.${a}`);
    for (const a of ADMIN_STORE_BULK_ACTIONS) assertLabelled(`store.bulk.${a}`);
  });
  it("모르는 기록 종류는 뜻을 바꾸지 않는다 (매장 = 「기타 기록」, 주문 = 알 수 없음 표시)", () => {
    expect(mapAuditAction("store.__unknown__", true)).toBe(storeOther);
    expect(describeStoreOrderAudit({ action: "store_order.__unknown__" }, true).known).toBe(false);
  });
});
