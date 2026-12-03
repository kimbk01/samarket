import { NextRequest, NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/admin/require-admin-permission";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import {
  ARCHIVE_CSV_MAX_PAGES,
  ARCHIVE_ROWS_PAGE_MAX,
  archiveRowsToCsv,
  isArchiveBackupId,
  parseArchivePage,
  type ArchiveBackupRowsPage,
} from "@/lib/finance/archive/archive-backup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * GET /api/admin/finance/archive/[id]?offset=&limit= — 압축본 한 표의 행(쪽 단위). 최고관리자만.
 * `?format=csv` — 그 표 전체를 CSV 로 내려받기(500행씩 읽어 붙임).
 */
export async function GET(req: NextRequest, ctx: Ctx) {
  const gate = await requireSuperAdmin();
  if (!gate.ok) return gate.response;

  const id = String((await ctx.params).id ?? "").trim();
  if (!isArchiveBackupId(id)) {
    return NextResponse.json({ ok: false, error: "invalid_id" }, { status: 400 });
  }
  const url = new URL(req.url);

  if (url.searchParams.get("format") === "csv") {
    let offset = 0;
    let columns: string[] = [];
    let label = "";
    let table = "";
    const rows: Record<string, unknown>[] = [];
    let complete = false;
    for (let guard = 0; guard < ARCHIVE_CSV_MAX_PAGES; guard += 1) {
      const { data, error } = await gate.sb.rpc("admin_archive_backup_rows", {
        p_id: id,
        p_offset: offset,
        p_limit: ARCHIVE_ROWS_PAGE_MAX,
      });
      const page = data as (ArchiveBackupRowsPage | { ok: false; error: string }) | null;
      if (error || !page || page.ok !== true) {
        const notFound = page && page.ok === false && page.error === "not_found";
        return NextResponse.json({ ok: false, error: notFound ? "not_found" : "load_failed" }, { status: notFound ? 404 : 500 });
      }
      if (guard === 0) {
        columns = page.columns;
        label = page.label;
        table = page.source_table;
      }
      rows.push(...page.rows);
      offset += page.rows.length;
      if (page.rows.length === 0 || offset >= page.row_count) {
        complete = true;
        break;
      }
    }
    if (!complete) {
      /* 잘린 파일을 정상처럼 내보내지 않는다 */
      return NextResponse.json({ ok: false, error: "too_large" }, { status: 413 });
    }
    /** 어드민 감사 5단계 SY7 — 보관본 전체 내려받기(개인정보·돈 기록 포함 가능)는 감사 기록에 남긴다 */
    await appendAdminRouteAudit(gate.sb, req, {
      actorId: gate.actor.userId,
      targetType: "finance_archive_backup",
      targetId: id,
      action: "finance_archive.csv_download",
      after: { label, source_table: table, rows: rows.length },
    });
    const csv = "﻿" + archiveRowsToCsv(columns, rows);
    const fileName = `${label}_${table}.csv`.replace(/[^A-Za-z0-9_.-]/g, "_");
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${fileName}"`,
        "cache-control": "no-store",
      },
    });
  }

  const { offset, limit } = parseArchivePage(url.searchParams.get("offset"), url.searchParams.get("limit"));
  const { data, error } = await gate.sb.rpc("admin_archive_backup_rows", { p_id: id, p_offset: offset, p_limit: limit });
  const page = data as (ArchiveBackupRowsPage | { ok: false; error: string }) | null;
  if (error || !page) {
    return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
  }
  if (page.ok !== true) {
    return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  }
  return NextResponse.json(page);
}
