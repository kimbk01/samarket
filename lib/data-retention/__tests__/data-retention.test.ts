/**
 * 어드민 감사 8단계 R1·R2·R3 — 보관 기간 SSOT · 자동 정리(기본 시험 실행) · 백업 기한 알림.
 * 켜짐 설정(`DATA_RETENTION_DELETE_ENABLED=1`)이 없으면 DELETE·이동 함수를 부르지 않는다.
 */
import "@/lib/i18n/admin-catalog";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import {
  DATA_RETENTION_BATCH_LIMIT,
  DATA_RETENTION_EXCLUDED_TABLES,
  DATA_RETENTION_TARGETS,
  dataRetentionCutoffIso,
  isDataRetentionDeleteEnabled,
} from "@/lib/data-retention/retention-policy";
import { runDataRetention } from "@/lib/data-retention/data-retention-run.server";
import { notifyOverdueBackups } from "@/lib/data-retention/backup-overdue-notify.server";
import { buildDataRetentionRows, dataRetentionRowStatus } from "@/lib/data-retention/data-retention-screen";

type Filter = [op: string, col: string, value: unknown];
type Call = {
  table: string;
  op: "count" | "boundary" | "delete";
  filters: Filter[];
  range?: [number, number];
  order?: string;
  orders?: string[];
};

/** 표별 「기한 지난 행 수」를 돌려주는 가짜 Supabase — 부른 순서·조건을 기록한다 */
function fakeSb(eligible: Record<string, number>, opts: { boundary?: string; rpcResult?: unknown } = {}) {
  const calls: Call[] = [];
  const rpc = vi.fn(async (_name: string, _args?: unknown) => ({ data: opts.rpcResult ?? 0, error: null }));
  const from = (table: string) => {
    const call: Call = { table, op: "boundary", filters: [] };
    const b: Record<string, unknown> = {};
    const result = () => {
      if (call.op === "count") return { count: eligible[table] ?? 0, data: null, error: null };
      if (call.op === "delete") return { count: Math.min(eligible[table] ?? 0, DATA_RETENTION_BATCH_LIMIT), data: null, error: null };
      return { data: [{ [call.orders?.[0] ?? "created_at"]: opts.boundary ?? "2026-01-01T00:00:00.000Z", id: "b-id" }], error: null };
    };
    Object.assign(b, {
      select: (_c: string, o?: { head?: boolean }) => {
        call.op = o?.head ? "count" : "boundary";
        calls.push(call);
        return b;
      },
      delete: () => {
        call.op = "delete";
        calls.push(call);
        return b;
      },
      lt: (col: string, v: unknown) => {
        call.filters.push(["lt", col, v]);
        return b;
      },
      not: (col: string, op: string, v: unknown) => {
        call.filters.push([`not.${op}`, col, v]);
        return b;
      },
      order: (col: string) => {
        call.order = call.order ?? col;
        call.orders = [...(call.orders ?? []), col];
        return b;
      },
      or: (expr: string) => {
        call.filters.push(["or", "", expr]);
        return b;
      },
      range: (a: number, z: number) => {
        call.range = [a, z];
        return b;
      },
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(result()).then(res, rej),
    });
    return b;
  };
  return { sb: { from, rpc } as never, calls, rpc };
}

const NOW = Date.parse("2026-12-04T00:00:00.000Z");

/** 표 1개를 메모리 행으로 흉내 — lt · or(시각 lt | 시각 eq + id lte) · order · range · delete(count) 만 */
function memorySb(table: string, rows: { id: string; created_at: string }[]) {
  const from = (t: string) => {
    let op: "count" | "select" | "delete" = "select";
    const preds: ((r: { id: string; created_at: string }) => boolean)[] = [];
    let range: [number, number] | null = null;
    const b: Record<string, unknown> = {};
    const matched = () =>
      (t === table ? rows : [])
        .filter((r) => preds.every((p) => p(r)))
        .sort((x, y) => x.created_at.localeCompare(y.created_at) || x.id.localeCompare(y.id));
    const result = () => {
      const m = matched();
      if (op === "count") return { count: m.length, error: null };
      if (op === "delete") {
        const ids = new Set(m.map((r) => r.id));
        for (let i = rows.length - 1; i >= 0; i--) if (t === table && ids.has(rows[i]!.id)) rows.splice(i, 1);
        return { count: ids.size, error: null };
      }
      return { data: range ? m.slice(range[0], range[1] + 1) : m, error: null };
    };
    Object.assign(b, {
      select: (_c: string, o?: { head?: boolean }) => ((op = o?.head ? "count" : "select"), b),
      delete: () => ((op = "delete"), b),
      lt: (_col: string, v: string) => (preds.push((r) => r.created_at < v), b),
      or: (expr: string) => {
        const m = /^created_at\.lt\."([^"]+)",and\(created_at\.eq\."([^"]+)",id\.lte\.([^)]+)\)$/.exec(expr);
        if (!m) throw new Error(`unexpected or: ${expr}`);
        const [, lt, eq, id] = m as unknown as [string, string, string, string];
        preds.push((r) => r.created_at < lt || (r.created_at === eq && r.id <= id));
        return b;
      },
      order: () => b,
      range: (a: number, z: number) => ((range = [a, z]), b),
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(result()).then(res, rej),
    });
    return b;
  };
  return { from, rpc: async () => ({ data: 0, error: null }) } as never;
}

describe("보관 기간 SSOT (감사 §5-8 결정 7)", () => {
  it("표·기간이 결정표와 같다", () => {
    const byTable = Object.fromEntries(DATA_RETENTION_TARGETS.map((t) => [t.table, t.days]));
    expect(byTable).toEqual({
      community_messenger_call_signals: 30,
      community_messenger_call_events: 180,
      community_messenger_call_session_participants: 180,
      notification_deliveries: 180,
      notification_campaign_deliveries: 180,
      notification_events: 180,
      admin_notifications: 90,
      audit_logs: 730,
      // 재감사 v2 §2-7 · 결정 6
      phone_otp_delivery_events: 90,
      chat_event_logs: 90,
      launch_intro_events: 180,
      // 2026-12-05 권장안 (Owner 「권장안으로 구현」)
      notification_logs: 180,
      recommendation_alert_events: 180,
    });
  });

  it("관리자 알림은 보관 표시 시각(archived_at) 기준, 감사 기록은 archive 이동 후 삭제", () => {
    expect(DATA_RETENTION_TARGETS.find((t) => t.table === "admin_notifications")?.timeColumn).toBe("archived_at");
    const audit = DATA_RETENTION_TARGETS.find((t) => t.table === "audit_logs");
    expect(audit?.mode).toBe("archive_then_delete");
    expect(DATA_RETENTION_TARGETS.filter((t) => t.mode === "archive_then_delete").map((t) => t.table)).toEqual(["audit_logs"]);
  });

  it("메신저 지표·광고 원본 3종은 대상이 아니고 제외 목록에 사유와 함께 있다 (2026-12-04 결정)", () => {
    const tables = DATA_RETENTION_TARGETS.map((t) => t.table);
    const excluded = Object.fromEntries(DATA_RETENTION_EXCLUDED_TABLES.map((x) => [x.table, x.reasonKey]));
    expect(tables).not.toContain("cm_monitoring_rollup_hourly");
    expect(excluded.cm_monitoring_rollup_hourly).toBe("admin_data_retention_excluded_monitoring_rollup");
    for (const t of ["delivery_ad_impression_events", "delivery_ad_click_events", "feed_ad_events"]) {
      expect(tables).not.toContain(t);
      expect(excluded[t]).toBe("admin_data_retention_excluded_ad_raw");
    }
    // 같은 표를 대상과 제외 두 곳에 두지 않는다
    expect(tables.filter((t) => t in excluded)).toEqual([]);
  });

  it("앱 진입 실패는 대상이 아니고 제외 목록 (기존 기록 코드가 30일 지난 행을 지움)", () => {
    expect(DATA_RETENTION_TARGETS.map((t) => t.table)).not.toContain("app_entry_failures");
    expect(DATA_RETENTION_EXCLUDED_TABLES.find((x) => x.table === "app_entry_failures")?.reasonKey).toBe(
      "admin_data_retention_excluded_entry_failures"
    );
  });

  it("메시지 표·통화 기록(call_logs)은 대상이 아니다", () => {
    const tables = DATA_RETENTION_TARGETS.map((t) => t.table);
    for (const t of [
      "community_messenger_messages",
      "chat_messages",
      "product_chat_messages",
      "order_chat_messages",
      "community_messenger_call_logs",
      "community_messenger_call_sessions",
    ]) {
      expect(tables).not.toContain(t);
      expect(DATA_RETENTION_EXCLUDED_TABLES.map((x) => x.table)).toContain(t);
    }
    expect(tables.some((t) => /messages$/.test(t))).toBe(false);
    expect(tables.some((t) => /call_logs/.test(t))).toBe(false);
  });

  it("켜짐 설정은 공통 판정 isEnvFlagOn (trim 뒤 '1'·'true') — 재감사 v2 §2-8", () => {
    expect(isDataRetentionDeleteEnabled({} as NodeJS.ProcessEnv)).toBe(false);
    expect(isDataRetentionDeleteEnabled({ DATA_RETENTION_DELETE_ENABLED: "0" } as never)).toBe(false);
    expect(isDataRetentionDeleteEnabled({ DATA_RETENTION_DELETE_ENABLED: "true" } as never)).toBe(true);
    expect(isDataRetentionDeleteEnabled({ DATA_RETENTION_DELETE_ENABLED: " 1 " } as never)).toBe(true);
  });

  it("기준 시각 = 지금 - 보관 일수", () => {
    const t = DATA_RETENTION_TARGETS.find((x) => x.table === "community_messenger_call_signals")!;
    expect(dataRetentionCutoffIso(t, NOW)).toBe("2026-11-04T00:00:00.000Z");
  });

  it("한 번에 5천 행", () => {
    expect(DATA_RETENTION_BATCH_LIMIT).toBe(5000);
  });
});

describe("자동 정리 실행", () => {
  it("켜짐 설정이 없으면 DELETE·이동 함수를 부르지 않고 대상 수만 센다", async () => {
    const { sb, calls, rpc } = fakeSb({ community_messenger_call_signals: 7250, audit_logs: 3 });
    const out = await runDataRetention({ sb, deleteEnabled: false, nowMs: NOW });
    expect(calls.some((c) => c.op === "delete")).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
    expect(out.dry_run).toBe(true);
    const sig = out.tables.find((x) => x.table === "community_messenger_call_signals")!;
    expect(sig).toMatchObject({ eligible: 7250, deleted: 0, error: null });
    expect(out.tables).toHaveLength(DATA_RETENTION_TARGETS.length);
  });

  it("켜면 5천 행 상한: 시각·id 순 가장 오래된 5천 행까지만 지운다 (5,000번째 행 = 경계, 경계 포함)", async () => {
    const { sb, calls } = fakeSb({ community_messenger_call_signals: 7250 }, { boundary: "2026-05-01T00:00:00.000Z" });
    const out = await runDataRetention({ sb, deleteEnabled: true, nowMs: NOW });
    const boundary = calls.find((c) => c.table === "community_messenger_call_signals" && c.op === "boundary")!;
    expect(boundary.range).toEqual([DATA_RETENTION_BATCH_LIMIT - 1, DATA_RETENTION_BATCH_LIMIT - 1]);
    expect(boundary.orders).toEqual(["created_at", "id"]);
    const del = calls.find((c) => c.table === "community_messenger_call_signals" && c.op === "delete")!;
    expect(del.filters).toContainEqual(["lt", "created_at", "2026-11-04T00:00:00.000Z"]);
    expect(del.filters.find((f) => f[0] === "or")?.[2]).toBe(
      'created_at.lt."2026-05-01T00:00:00.000Z",and(created_at.eq."2026-05-01T00:00:00.000Z",id.lte.b-id)'
    );
    const sig = out.tables.find((x) => x.table === "community_messenger_call_signals")!;
    expect(sig.capped).toBe(true);
  });

  it("같은 시각 6천 행 → 정확히 5천 행 삭제 (멈추지 않음)", async () => {
    const ts = "2026-05-01T00:00:00.000Z";
    const rows = Array.from({ length: 6000 }, (_, i) => ({ id: `id-${String(i).padStart(5, "0")}`, created_at: ts }));
    const sb = memorySb("community_messenger_call_signals", rows);
    const out = await runDataRetention({ sb, deleteEnabled: true, nowMs: NOW });
    expect(out.tables.find((x) => x.table === "community_messenger_call_signals")).toMatchObject({ deleted: 5000, capped: true, error: null });
    expect(rows.length).toBe(1000);
    expect(rows[0]!.id).toBe("id-05000");
  });

  it("켜도 대상이 상한 이하면 기준 시각까지 지우고, 0 이면 DELETE 를 부르지 않는다", async () => {
    const { sb, calls } = fakeSb({ community_messenger_call_events: 330 });
    await runDataRetention({ sb, deleteEnabled: true, nowMs: NOW });
    const del = calls.find((c) => c.table === "community_messenger_call_events" && c.op === "delete")!;
    expect(del.filters).toContainEqual(["lt", "created_at", "2026-06-07T00:00:00.000Z"]);
    expect(calls.some((c) => c.table === "community_messenger_call_events" && c.op === "boundary")).toBe(false);
    expect(calls.some((c) => c.table === "notification_deliveries" && c.op === "delete")).toBe(false);
  });

  it("메시지·통화 기록 표에는 어떤 요청도 보내지 않는다", async () => {
    const { sb, calls } = fakeSb({ community_messenger_messages: 99, community_messenger_call_logs: 99 });
    await runDataRetention({ sb, deleteEnabled: true, nowMs: NOW });
    expect(calls.some((c) => /messages$|call_logs/.test(c.table))).toBe(false);
  });

  it("감사 기록은 켜졌을 때만 이동+삭제 함수(5천 상한)로, 표에 직접 DELETE 하지 않는다", async () => {
    const { sb, calls, rpc } = fakeSb({ audit_logs: 12 }, { rpcResult: 12 });
    const out = await runDataRetention({ sb, deleteEnabled: true, nowMs: NOW });
    expect(calls.some((c) => c.table === "audit_logs" && c.op === "delete")).toBe(false);
    expect(rpc).toHaveBeenCalledWith("data_retention_archive_audit_logs", {
      p_older_than: "2024-12-04T00:00:00.000Z",
      p_limit: DATA_RETENTION_BATCH_LIMIT,
    });
    expect(out.tables.find((x) => x.table === "audit_logs")).toMatchObject({ eligible: 12, deleted: 12 });
  });

  it("관리자 알림은 보관 표시 뒤 90일 지난 것만(archived_at 기준)", async () => {
    const { sb, calls } = fakeSb({ admin_notifications: 4 });
    await runDataRetention({ sb, deleteEnabled: true, nowMs: NOW });
    const del = calls.find((c) => c.table === "admin_notifications" && c.op === "delete")!;
    expect(del.filters).toContainEqual(["lt", "archived_at", "2026-09-05T00:00:00.000Z"]);
  });
});

describe("백업 기한 지남 알림 (R3·NS9)", () => {
  const item = (schema: string, table: string, keepOriginal: string, label = schema) => ({
    id: `${schema}-${table}`,
    label,
    source_schema: schema,
    source_table: table,
    row_count: 1,
    reason: "r",
    created_at: "2026-11-01T00:00:00Z",
    original_created_on: "2026-11-01",
    keep_original_until: keepOriginal,
    keep_archive_until: "2027-11-01",
    original_dropped_at: null,
    stored_bytes: 1,
    raw_bytes: 1,
  });

  /** rpc(목록) 1 · 감사 기록 조회(이미 보낸 키) · 감사 기록 쓰기를 세는 가짜 */
  function backupSb(
    list: unknown[],
    alreadyNotified: string[] = [],
    listError = false,
    unregistered: { schema: string; table: string }[] = []
  ) {
    const counts = { rpc: 0, auditSelect: 0, auditInsert: 0 };
    const rpcNames: string[] = [];
    const inserted: Record<string, unknown>[] = [];
    let selectFilters: [string, unknown][] = [];
    const sb = {
      rpc: async (name: string) => {
        counts.rpc += 1;
        rpcNames.push(name);
        if (name === "admin_unregistered_backup_tables") return { data: unregistered, error: null };
        return listError ? { data: null, error: { message: "x" } } : { data: list, error: null };
      },
      from: (table: string) => {
        if (table !== "audit_logs") throw new Error(`unexpected table ${table}`);
        const b: Record<string, unknown> = {};
        Object.assign(b, {
          select: () => ((counts.auditSelect += 1), (selectFilters = []), b),
          eq: (c: string, v: unknown) => (selectFilters.push([c, v]), b),
          in: (c: string, v: unknown) => (selectFilters.push([c, v]), b),
          insert: async (row: Record<string, unknown>) => ((counts.auditInsert += 1), inserted.push(row), { error: null }),
          then: (res: (v: unknown) => unknown) =>
            Promise.resolve({ data: alreadyNotified.map((k) => ({ target_id: k })), error: null }).then(res),
        });
        return b;
      },
    };
    return { sb: sb as never, counts, inserted, rpcNames, filters: () => selectFilters };
  }

  it("묶음 = 스키마+기한 · 이미 보낸 키는 받는 사람 확인 전에 한 번의 조회로 거름 · 보낸 키는 감사 기록에 남김", async () => {
    const { sb, counts, inserted, filters } = backupSb(
      [
        item("public", "_backup_x_20271108", "2026-12-01", "public_backup_tables"),
        item("public", "_backup_y_20271108", "2026-12-01", "public_backup_tables"),
        item("public", "_backup_z", "2026-12-02", "public_backup_tables"),
        item("backup_new", "t", "2099-01-01"),
      ],
      ["data_backup_overdue:public:2026-12-02"]
    );
    const notify = vi.fn(async () => ({ ok: true as const, created: 1, skippedRecipients: 0, pushed: 1 }));
    const out = await notifyOverdueBackups({ sb, nowMs: NOW, notify });
    expect(out).toMatchObject({ overdueGroups: 2, alreadyNotified: 1, notified: 1, error: null });
    expect(counts).toEqual({ rpc: 2, auditSelect: 1, auditInsert: 1 });
    // 기한 지남·미등록 두 종류의 「이미 보냄」을 한 번의 조회로
    expect(filters()).toContainEqual(["action", ["data_retention.backup_overdue_notified", "data_retention.backup_unregistered_notified"]]);
    expect(notify).toHaveBeenCalledTimes(1);
    const input = (notify.mock.calls[0] as unknown[])[1] as Record<string, unknown>;
    expect(input).toMatchObject({
      kind: "data_backup_overdue",
      superAdminOnly: true,
      dedupeKey: "data_backup_overdue:public:2026-12-01",
      linkUrl: "/admin/finance/archive",
    });
    expect(inserted[0]).toMatchObject({
      action: "data_retention.backup_overdue_notified",
      target_type: "data_backup",
      target_id: "data_backup_overdue:public:2026-12-01",
    });
  });

  it("모두 이미 보냈으면 알림·쓰기 없음 (하루 호출 = 목록 1 + 미등록 대조 1 + 조회 1)", async () => {
    const { sb, counts } = backupSb([item("backup_a", "t", "2026-12-01")], ["data_backup_overdue:backup_a:2026-12-01"]);
    const notify = vi.fn();
    const out = await notifyOverdueBackups({ sb, nowMs: NOW, notify });
    expect(notify).not.toHaveBeenCalled();
    expect(counts).toEqual({ rpc: 2, auditSelect: 1, auditInsert: 0 });
    expect(out.notified).toBe(0);
  });

  it("기한 지난 것·미등록 백업이 없으면 감사 조회도 하지 않음 (목록 1 + 미등록 대조 1)", async () => {
    const { sb, counts } = backupSb([item("backup_new", "t", "2099-01-01")]);
    await notifyOverdueBackups({ sb, nowMs: NOW, notify: vi.fn() });
    expect(counts).toEqual({ rpc: 2, auditSelect: 0, auditInsert: 0 });
  });

  it("재감사 v2 §2-6: 받는 사람 0명(created 0)이면 실패로 기록 · 감사 기록 안 남김 → 다음 날 다시 시도", async () => {
    const { sb, counts } = backupSb([item("backup_a", "t", "2026-12-01")]);
    const notify = vi.fn(async () => ({ ok: true as const, created: 0, skippedRecipients: 0, pushed: 0 }));
    const out = await notifyOverdueBackups({ sb, nowMs: NOW, notify });
    expect(out).toMatchObject({ notified: 0, failed: 1, error: "notify_failed" });
    expect(counts.auditInsert).toBe(0);
  });

  it("재감사 v2 §2-4: 실제 백업 표 ↔ 등록부 매일 대조 — 미등록 표는 알림 1건 + 표마다 감사 기록(다시 알리지 않음)", async () => {
    const { sb, counts, inserted, rpcNames, filters } = backupSb([], ["data_backup_unregistered:backup_old.t0"], false, [
      { schema: "dipick_audit_backup_20261202", table: "store_fee_policies_qa" },
      { schema: "backup_old", table: "t0" },
    ]);
    const notify = vi.fn(async () => ({ ok: true as const, created: 2, skippedRecipients: 0, pushed: 2 }));
    const out = await notifyOverdueBackups({ sb, nowMs: NOW, notify });
    expect(rpcNames).toContain("admin_unregistered_backup_tables");
    expect(out).toMatchObject({ unregistered: 2, unregisteredNotified: 1, error: null });
    expect(notify).toHaveBeenCalledTimes(1);
    const input = (notify.mock.calls[0] as unknown[])[1] as Record<string, unknown>;
    expect(input).toMatchObject({ kind: "data_backup_unregistered", superAdminOnly: true, linkUrl: "/admin/finance/archive" });
    expect(String(input.body)).toContain("dipick_audit_backup_20261202.store_fee_policies_qa");
    expect(String(input.body)).not.toContain("backup_old.t0");
    expect(filters()).toContainEqual(["action", ["data_retention.backup_overdue_notified", "data_retention.backup_unregistered_notified"]]);
    expect(inserted.map((r) => r.target_id)).toEqual(["data_backup_unregistered:dipick_audit_backup_20261202.store_fee_policies_qa"]);
    expect(counts.auditSelect).toBe(1);
  });

  it("미등록 알림도 받는 사람 0명이면 감사 기록 없이 실패", async () => {
    const { sb, counts } = backupSb([], [], false, [{ schema: "backup_x", table: "t" }]);
    const notify = vi.fn(async () => ({ ok: true as const, created: 0, skippedRecipients: 0, pushed: 0 }));
    const out = await notifyOverdueBackups({ sb, nowMs: NOW, notify });
    expect(out).toMatchObject({ unregisteredNotified: 0, failed: 1, error: "notify_failed" });
    expect(counts.auditInsert).toBe(0);
  });

  it("알림 실패면 감사 기록을 남기지 않아 다음 날 다시 시도", async () => {
    const { sb, counts } = backupSb([item("backup_a", "t", "2026-12-01")]);
    const notify = vi.fn(async () => ({ ok: false as const, error: "x", queued: false }));
    const out = await notifyOverdueBackups({ sb, nowMs: NOW, notify });
    expect(out.failed).toBe(1);
    expect(counts.auditInsert).toBe(0);
  });

  it("목록을 못 읽으면 알림 없이 오류만", async () => {
    const { sb } = backupSb([], [], true);
    const notify = vi.fn();
    const out = await notifyOverdueBackups({ sb, nowMs: NOW, notify });
    expect(out.error).toBe("backup_list_failed");
    expect(notify).not.toHaveBeenCalled();
  });
});

describe("화면 결과 표시", () => {
  it("시험 실행이면 「상한 도달」 대신 「대상 n건 · 시험 실행」", () => {
    const run = {
      at: "2026-12-04T20:40:00Z",
      result: {
        dry_run: true,
        tables: [{ table: "community_messenger_call_signals", eligible: 7250, deleted: 0, capped: true, error: null }],
      },
    };
    const row = buildDataRetentionRows(run).find((r) => r.target.table === "community_messenger_call_signals")!;
    expect(dataRetentionRowStatus(row)).toEqual({ kind: "dry", eligible: 7250 });
    const real = buildDataRetentionRows({ ...run, result: { ...run.result, dry_run: false } }).find(
      (r) => r.target.table === "community_messenger_call_signals"
    )!;
    expect(dataRetentionRowStatus(real)).toEqual({ kind: "capped" });
  });
});
