"use client";

import type { ReactNode } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { DibayBottomSheet } from "@/components/ui/dibay-overlay";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { OverlayUi } from "@/lib/ui/dibay-overlay-contract";

/**
 * 어드민 감사 7단계 S3 — 등록·수정 시트의 표준은 이 `AdminFormSheet` 하나. `footer` 칸은 시트 아래 고정 바로 그려진다
 * (`DibayBottomSheet` footer). 「취소 / 저장」 은 `AdminFormSheetSaveBar` 를 footer 에 넣는다 — 저장(초록)은 1개만, 취소는 왼쪽.
 */

interface AdminFormSheetProps {
  title: ReactNode;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
  maxWidthClass?: string;
  /** false 면 처리 중 바깥 탭·뒤로가기로 닫히지 않음 (기본 true) */
  dismissible?: boolean;
}

export function AdminFormSheet({
  title,
  subtitle,
  children,
  footer,
  onClose,
  maxWidthClass = "max-w-2xl",
  dismissible = true,
}: AdminFormSheetProps) {
  return (
    <DibayBottomSheet
      open
      onClose={onClose}
      dismissible={dismissible}
      title={title}
      panelClassName={`${maxWidthClass} mx-auto`}
      footer={
        footer ? (
          <div className="mt-3 border-t border-[color:var(--overlay-border)] pt-3">{footer}</div>
        ) : undefined
      }
    >
      {subtitle ? <p className={`mb-3 ${OverlayUi.bodySecondary}`}>{subtitle}</p> : null}
      {children}
    </DibayBottomSheet>
  );
}

/** S3 — 시트 아래 고정 「취소 / 저장」 (CTA 어휘 `adminCta("cancel"|"save")`). 저장 문구만 바꿀 때 `saveLabel`. */
export function AdminFormSheetSaveBar({
  onCancel,
  onSave,
  saving = false,
  saveDisabled = false,
  saveLabel,
  formId,
}: {
  onCancel: () => void;
  /** 폼 제출로 저장하면 생략하고 `formId` 를 준다 */
  onSave?: () => void;
  saving?: boolean;
  saveDisabled?: boolean;
  saveLabel?: ReactNode;
  /** 저장 버튼을 `<form id>` 의 submit 으로 */
  formId?: string;
}) {
  const { language } = useI18n();
  const ko = language !== "en";
  return (
    <div className="flex justify-end gap-2" data-admin-form-sheet-save-bar="1">
      <AdminActionButton variant="secondary" disabled={saving} onClick={onCancel}>
        {adminCta("cancel", ko)}
      </AdminActionButton>
      <AdminActionButton
        variant="primary"
        type={formId ? "submit" : "button"}
        form={formId}
        disabled={saving || saveDisabled}
        aria-busy={saving || undefined}
        onClick={formId ? undefined : onSave}
      >
        {saveLabel ?? adminCta("save", ko)}
      </AdminActionButton>
    </div>
  );
}
