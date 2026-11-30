"use client";

/**
 * 광고 제한 등록 창 (시안 8-4): 대상 [회원 / 매장 조회] · 기간 [7일 / 30일 / 영구] · 사유 5개 · 메모 → 제한 등록.
 * 저장 = 확인 엔진(`confirmAdminAction`) 뒤 POST /api/admin/ads-console/sanctions/restrictions (감사 ad_restriction.create).
 */
import { useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { DibayDialog, DibayOverlayButton } from "@/components/ui/dibay-overlay";
import { OverlayUi } from "@/lib/ui/dibay-overlay-contract";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import { AdminListItemButton } from "@/components/admin/ui/AdminListItemButton";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import {
  AD_RESTRICTION_DURATIONS,
  AD_RESTRICTION_DURATION_LABEL_KEY,
  AD_SANCTION_REASON_CODES,
  AD_SANCTION_REASON_LABEL_KEY,
  type AdRestrictionDuration,
  type AdRestrictionSubjectType,
  type AdSanctionReasonCode,
} from "@/lib/ads/sanctions/sanction-contract";

const API = "/api/admin/ads-console/sanctions";
const INPUT =
  "w-full rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2 sam-text-body text-sam-fg";

type Subject = { id: string; name: string };

export function AdminAdRestrictionRegisterDialog({
  open,
  onClose,
  onSaved,
  errorText,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  errorText: (code: string | null | undefined) => string;
}) {
  const { t, language } = useI18n();
  const [subjectType, setSubjectType] = useState<AdRestrictionSubjectType>("member");
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Subject[] | null>(null);
  const [subject, setSubject] = useState<Subject | null>(null);
  const [duration, setDuration] = useState<AdRestrictionDuration>("7d");
  const [reasonCode, setReasonCode] = useState<AdSanctionReasonCode>("false_ad");
  const [memo, setMemo] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setSubjectType("member");
      setQ("");
      setResults(null);
      setSubject(null);
      setDuration("7d");
      setReasonCode("false_ad");
      setMemo("");
      setErr(null);
      setBusy(false);
    }
  }, [open]);

  const lookup = async () => {
    setErr(null);
    setSubject(null);
    try {
      const res = await fetch(`${API}/subjects?type=${subjectType}&q=${encodeURIComponent(q.trim())}`, {
        credentials: "include",
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; items?: Subject[]; error?: string };
      if (!res.ok || !j.ok) {
        setErr(errorText(j.error));
        return;
      }
      setResults(j.items ?? []);
    } catch {
      setErr(errorText("network_error"));
    }
  };

  const submit = async () => {
    if (!subject) {
      setErr(t("ads_sanction_err_subject_required"));
      return;
    }
    // 확인 엔진 하나(`confirmAdminAction`) — 누가·얼마 동안·왜 막히는지 보고 확정
    const confirmed = await confirmAdminAction({
      ko: language !== "en",
      action: "save",
      title: t("ads_sanction_register_confirm_title"),
      description: t("ads_sanction_register_confirm_desc", {
        name: subject.name,
        type: t(subjectType === "member" ? "ads_sanction_subject_member" : "ads_sanction_subject_store"),
        duration: t(AD_RESTRICTION_DURATION_LABEL_KEY[duration]),
        reason: t(AD_SANCTION_REASON_LABEL_KEY[reasonCode]),
      }),
      confirmLabel: t("ads_sanction_register_btn"),
    });
    if (!confirmed.ok) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`${API}/restrictions`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subjectType, subjectId: subject.id, duration, reasonCode, memo: memo.trim() || null }),
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !j.ok) {
        setErr(errorText(j.error));
        return;
      }
      onSaved();
    } catch {
      setErr(errorText("network_error"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <DibayDialog
      open={open}
      onClose={busy ? undefined : onClose}
      dismissible={!busy}
      title={t("ads_sanction_dialog_title")}
      description={t("ads_sanction_dialog_desc")}
      ariaLabel={t("ads_sanction_dialog_title")}
    >
      <div className="space-y-3" data-admin-ad-restriction-dialog="1">
        <div>
          <p className={OverlayUi.caption}>{t("ads_sanction_field_subject_type")}</p>
          <div className="mt-1 flex gap-2">
            {(["member", "store"] as const).map((type) => (
              <AdminChipButton
                key={type}
                selected={subjectType === type}
                disabled={busy}
                onClick={() => {
                  setSubjectType(type);
                  setResults(null);
                  setSubject(null);
                }}
              >
                {t(type === "member" ? "ads_sanction_subject_member" : "ads_sanction_subject_store")}
              </AdminChipButton>
            ))}
          </div>
        </div>

        <div>
          <label className={`block ${OverlayUi.caption}`} htmlFor="ad-restriction-subject-q">
            {t("ads_sanction_field_subject")}
          </label>
          <div className="mt-1 flex gap-2">
            <input
              id="ad-restriction-subject-q"
              className={INPUT}
              value={q}
              disabled={busy}
              placeholder={t("ads_sanction_field_subject_placeholder")}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void lookup();
                }
              }}
            />
            <AdminActionButton size="md" disabled={busy || q.trim().length < 2} onClick={() => void lookup()}>
              {t("ads_sanction_lookup_btn")}
            </AdminActionButton>
          </div>
          {results !== null ? (
            results.length === 0 ? (
              <p className="mt-1 sam-text-helper text-sam-muted">{t("ads_sanction_lookup_empty")}</p>
            ) : (
              <ul className="mt-1 max-h-40 overflow-y-auto rounded-ui-rect border border-sam-border" data-admin-ad-restriction-results="1">
                {results.map((s) => (
                  <li key={s.id}>
                    <AdminListItemButton selected={subject?.id === s.id} disabled={busy} onClick={() => setSubject(s)}>
                      <span className="sam-text-body text-sam-fg">{s.name}</span>
                    </AdminListItemButton>
                  </li>
                ))}
              </ul>
            )
          ) : null}
          {subject ? (
            <p className="mt-1 sam-text-helper text-sam-fg">{t("ads_sanction_selected", { name: subject.name })}</p>
          ) : null}
        </div>

        <div>
          <p className={OverlayUi.caption}>{t("ads_sanction_field_duration")}</p>
          <div className="mt-1 flex flex-wrap gap-2">
            {AD_RESTRICTION_DURATIONS.map((d) => (
              <AdminChipButton key={d} selected={duration === d} disabled={busy} onClick={() => setDuration(d)}>
                {t(AD_RESTRICTION_DURATION_LABEL_KEY[d])}
              </AdminChipButton>
            ))}
          </div>
        </div>

        <div>
          <p className={OverlayUi.caption}>{t("ads_sanction_field_reason")}</p>
          <div className="mt-1 flex flex-wrap gap-2">
            {AD_SANCTION_REASON_CODES.map((c) => (
              <AdminChipButton key={c} selected={reasonCode === c} disabled={busy} onClick={() => setReasonCode(c)}>
                {t(AD_SANCTION_REASON_LABEL_KEY[c])}
              </AdminChipButton>
            ))}
          </div>
        </div>

        <label className={`block ${OverlayUi.caption}`}>
          {t("ads_sanction_field_memo")}
          <textarea
            className={`mt-1 ${INPUT}`}
            rows={2}
            maxLength={1000}
            value={memo}
            disabled={busy}
            onChange={(e) => setMemo(e.target.value)}
          />
        </label>

        {err ? (
          <p className="sam-text-helper text-sam-danger" role="alert">
            {err}
          </p>
        ) : null}
      </div>
      <div className={`${OverlayUi.actionsRow} mt-4`}>
        <DibayOverlayButton roleTone="secondary" onClick={onClose} disabled={busy}>
          {t("ads_console_c2_btn_cancel")}
        </DibayOverlayButton>
        <DibayOverlayButton
          roleTone="primary"
          disabled={busy || !subject}
          loading={busy}
          onClick={() => void submit()}
          data-admin-ad-restriction-submit="1"
        >
          {t("ads_sanction_register_btn")}
        </DibayOverlayButton>
      </div>
    </DibayDialog>
  );
}
