"use client";

/**
 * 「CSV 내보내기」 버튼 (정보 공유 단독 운영 2단계) — 지금 필터 그대로 목록을 끝까지 읽어 내려받는다.
 * 결과(상한에 닿음·실패)는 버튼 옆 한 줄로 알린다.
 */
import { useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { ADMIN_CSV_MAX_ROWS, buildAdminCsv, downloadAdminCsv } from "@/lib/admin/ui-standard/admin-csv";

export type CommunityCsvBuild = () => Promise<
  { filename: string; header: string[]; rows: (string | number | boolean | null | undefined)[][]; truncated: boolean } | null
>;

export function CommunityCsvExportButton({ build, disabled = false }: { build: CommunityCsvBuild; disabled?: boolean }) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: "warn" | "error"; text: string } | null>(null);
  const run = async () => {
    setBusy(true);
    setNote(null);
    try {
      const r = await build();
      if (!r) {
        setNote({ tone: "error", text: t("admin_community_csv_failed") });
        return;
      }
      downloadAdminCsv(r.filename, buildAdminCsv(r.header, r.rows));
      if (r.truncated) setNote({ tone: "warn", text: t("admin_community_csv_truncated", { n: ADMIN_CSV_MAX_ROWS }) });
    } catch {
      setNote({ tone: "error", text: t("admin_community_csv_failed") });
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="inline-flex items-center gap-2">
      <AdminActionButton variant="secondary" disabled={disabled || busy} onClick={() => void run()} data-admin-csv-export="1">
        {busy ? t("admin_community_csv_busy") : adminCta("exportCsv", ko)}
      </AdminActionButton>
      {note ? (
        <span role={note.tone === "error" ? "alert" : "status"} className={`text-[12px] ${note.tone === "error" ? "text-sam-danger" : "text-sam-warning"}`}>
          {note.text}
        </span>
      ) : null}
    </span>
  );
}
