import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/admin/require-admin-permission";
import {
  DATA_RETENTION_AUDIT_ACTION,
  DATA_RETENTION_AUDIT_TARGET_TYPE,
  isDataRetentionDeleteEnabled,
} from "@/lib/data-retention/retention-policy";
import { isStoreProductImagesOrphanGcDeleteEnabled } from "@/lib/stores/store-product-images-orphan-gc";
import { isPointExpireCronEnabled } from "@/lib/points/point-expire-utils";
import type { DataRetentionJobRun, DataRetentionScreenResponse } from "@/lib/data-retention/data-retention-screen";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 마지막 실행 기록 = 예약 작업이 남긴 감사 기록 (cron 실행 원장 표는 없다 — 고아 사진 정리와 같은 방식) */
const JOB_AUDIT = {
  cleanup: { targetType: DATA_RETENTION_AUDIT_TARGET_TYPE, action: DATA_RETENTION_AUDIT_ACTION },
  orphanGc: { targetType: "store_images", action: "store_images.orphan_gc" },
  pointExpire: { targetType: "point_expire", action: "point_expire.cron" },
} as const;

/**
 * GET /api/admin/system/data-retention — 시스템 › 자료 › 보관 기간 (어드민 감사 8단계). 최고관리자만.
 * 표·기간은 화면이 SSOT(`retention-policy.ts`)를 그대로 쓰고, 여기서는 켜짐 여부 + 마지막 실행 결과만 준다.
 * 호출: 관리자 확인 + 감사 기록 최신 1행 × 3 (동시).
 */
export async function GET() {
  const gate = await requireSuperAdmin();
  if (!gate.ok) return gate.response;
  const latest = async (job: { targetType: string; action: string }): Promise<DataRetentionJobRun | null> => {
    const { data, error } = await gate.sb
      .from("audit_logs")
      .select("created_at, after_json")
      .eq("target_type", job.targetType)
      .eq("action", job.action)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw new Error("load_failed");
    if (!data) return null;
    const row = data as { created_at?: unknown; after_json?: unknown };
    return {
      at: String(row.created_at ?? ""),
      result: row.after_json && typeof row.after_json === "object" ? (row.after_json as Record<string, unknown>) : {},
    };
  };
  try {
    const [cleanup, orphanGc, pointExpire] = await Promise.all([
      latest(JOB_AUDIT.cleanup),
      latest(JOB_AUDIT.orphanGc),
      latest(JOB_AUDIT.pointExpire),
    ]);
    const body: DataRetentionScreenResponse = {
      ok: true,
      enabled: {
        cleanup: isDataRetentionDeleteEnabled(),
        orphanGc: isStoreProductImagesOrphanGcDeleteEnabled(),
        pointExpire: isPointExpireCronEnabled(),
      },
      runs: { cleanup, orphanGc, pointExpire },
    };
    return NextResponse.json(body);
  } catch {
    return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
  }
}
