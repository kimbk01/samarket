"use client";

import type { ReactNode } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminActionButton, type AdminActionVariant } from "@/components/admin/ui/AdminActionButton";
import { AdminGuardedButton } from "@/components/admin/ui/AdminGuardedButton";
import { DibayBottomSheet } from "@/components/ui/dibay-overlay";
import { ADMIN_CTA_KEY } from "@/lib/admin/ui-standard/admin-cta";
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

/**
 * S3 — 시트 아래 고정 바 (재감사 v2 §6-11: 시트를 쓰는 모든 화면의 단일 정의).
 * 왼쪽 「취소」(보조) · 가운데 보조 동작(`actions`) · 오른쪽 주 동작 1개(기본 「저장」 초록).
 * - 주 동작 없이 닫기만 있는 상세 시트: `onSave`·`formId` 를 주지 않고 `cancelLabel` 에 「닫기」.
 * - 되돌릴 수 없는 처리(지급·삭제 등): `saveVariant="danger"`.
 * - 권한 없는 주 동작: `saveGuardPath` — 꺼짐 + 이유 표시(`AdminGuardedButton`, S6).
 */
export function AdminFormSheetSaveBar({
  onCancel,
  onSave,
  saving = false,
  saveDisabled = false,
  saveLabel,
  saveVariant = "primary",
  saveGuardPath,
  saveTitle,
  cancelLabel,
  cancelDisabled = false,
  actions,
  formId,
  saveData,
}: {
  onCancel: () => void;
  /** 폼 제출로 저장하면 생략하고 `formId` 를 준다. 둘 다 없으면 주 동작 없이 취소(닫기)만 그린다. */
  onSave?: () => void;
  saving?: boolean;
  saveDisabled?: boolean;
  saveLabel?: ReactNode;
  saveVariant?: Extract<AdminActionVariant, "primary" | "danger" | "warning">;
  /** 접근표 경로 — 이 경로의 쓰기 권한이 없으면 주 동작을 끄고 이유를 보인다 */
  saveGuardPath?: string;
  /** 주 동작이 꺼진 이유 등 보조 설명 (권한 이유가 있으면 그쪽이 우선) */
  saveTitle?: string;
  cancelLabel?: ReactNode;
  /** 처리 중이 아니어도 취소를 막을 때 (기본: 저장 중에만 막음) */
  cancelDisabled?: boolean;
  /** 취소와 주 동작 사이 보조 동작 (AdminActionButton·AdminGuardedButton) */
  actions?: ReactNode;
  /** 저장 버튼을 `<form id>` 의 submit 으로 */
  formId?: string;
  /** 주 동작 버튼에 붙일 `data-*` 속성 (화면별 시험·측정 표시) */
  saveData?: Record<`data-${string}`, string>;
}) {
  const { t } = useI18n();
  const saveProps = {
    ...saveData,
    variant: saveVariant,
    type: formId ? ("submit" as const) : ("button" as const),
    form: formId,
    disabled: saving || saveDisabled,
    title: saveTitle,
    "aria-busy": saving || undefined,
    "data-admin-form-sheet-save": "1",
    onClick: formId ? undefined : onSave,
    children: saveLabel ?? t(ADMIN_CTA_KEY.save),
  };
  return (
    <div className="flex flex-wrap items-center justify-end gap-2" data-admin-form-sheet-save-bar="1">
      <AdminActionButton variant="secondary" disabled={saving || cancelDisabled} onClick={onCancel}>
        {cancelLabel ?? t(ADMIN_CTA_KEY.cancel)}
      </AdminActionButton>
      {actions ? <span className="flex flex-1 flex-wrap items-center justify-end gap-2">{actions}</span> : null}
      {onSave || formId ? (
        saveGuardPath ? (
          <AdminGuardedButton guardPath={saveGuardPath} showReason {...saveProps} />
        ) : (
          <AdminActionButton {...saveProps} />
        )
      ) : null}
    </div>
  );
}
