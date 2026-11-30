"use client";

/**
 * 광고 등록 › 당겨서 새로고침 광고 — 이름을 넣어 초안을 만든 뒤 기존 상세 화면(`/admin/ptr-reveal-ads/[id]`)에서
 * 그림 3종(휴대폰 4:1·태블릿 8:1·로고) · 화면 · 연결 · 기간을 정한다.
 * 만들기 = 기존 목록 화면과 같은 호출 `POST /api/admin/platform-popup-campaigns` {presentationType: ptr_reveal} (새 엔진 없음).
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminResultBanner } from "@/components/admin/ui/AdminStateViews";
import { useAdminWriteGuard } from "@/components/admin/access/use-admin-route-access";

export function AdsConsolePtrCreate() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const router = useRouter();
  const writeGuard = useAdminWriteGuard("/admin/ptr-reveal-ads");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: false; code: string } | null>(null);

  const create = async () => {
    if (!name.trim() || busy || !writeGuard.guard()) return;
    setBusy(true);
    setResult(null);
    try {
      const res = await fetch("/api/admin/platform-popup-campaigns", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), presentationType: "ptr_reveal", surfaces: ["GLOBAL"] }),
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; id?: string; error?: string };
      if (!res.ok || !j.ok || !j.id) {
        setResult({ ok: false, code: j.error ?? "create_failed" });
        return;
      }
      router.push(`/admin/ptr-reveal-ads/${encodeURIComponent(j.id)}`);
    } catch {
      setResult({ ok: false, code: "network_error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-3 rounded-ui-rect border border-sam-border bg-sam-surface p-4" data-ads-console-ptr-create="1">
      <p className="text-[13px] text-sam-muted">{t("ads_console_c2_ptr_desc")}</p>
      <label className="block text-[13px] text-sam-fg">
        {t("ads_console_c2_ptr_name")}
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={120}
          disabled={busy}
          className="mt-1 w-full rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2 text-[14px] text-sam-fg"
        />
      </label>
      <AdminActionButton
        variant="primary"
        disabled={!name.trim() || busy || !writeGuard.allowed}
        onClick={() => void create()}
        data-ads-console-ptr-create-submit="1"
      >
        {t("ads_console_c2_ptr_create")}
      </AdminActionButton>
      <AdminResultBanner ko={ko} result={result} onClose={() => setResult(null)} />
    </section>
  );
}
