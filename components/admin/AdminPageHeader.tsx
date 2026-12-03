"use client";

import { Children, type ReactNode } from "react";
import type { MessageKey } from "@/lib/i18n/messages";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AppBackButton } from "@/components/navigation/AppBackButton";

/**
 * 어드민 감사 7단계 S1 — 페이지 머리 오른쪽 버튼 자리. 주 버튼(초록) 최대 1개 · 보조 버튼 최대 2개.
 * 버튼은 `AdminActionButton`·`AdminActionLink`·`AdminGuardedButton` 으로 그린다. 600 미만 폭에서는 제목 아래로 내려간다.
 */
export type AdminPageHeaderActions = {
  primary?: ReactNode;
  secondary?: readonly ReactNode[];
};

export const ADMIN_PAGE_HEADER_MAX_PRIMARY = 1;
export const ADMIN_PAGE_HEADER_MAX_SECONDARY = 2;

function presentSecondary(actions: AdminPageHeaderActions | undefined): ReactNode[] {
  return (actions?.secondary ?? []).filter((x) => x !== null && x !== undefined && x !== false);
}

/** 버튼 개수 검사 — 넘으면 이유 목록(개발 중 경고·시험용). 빈 값(null·false)은 세지 않는다. */
export function adminPageHeaderActionProblems(actions: AdminPageHeaderActions | undefined): string[] {
  if (!actions) return [];
  const primary = Children.toArray(actions.primary).length;
  const secondary = presentSecondary(actions).length;
  const out: string[] = [];
  if (primary > ADMIN_PAGE_HEADER_MAX_PRIMARY) out.push(`primary ${primary} > ${ADMIN_PAGE_HEADER_MAX_PRIMARY}`);
  if (secondary > ADMIN_PAGE_HEADER_MAX_SECONDARY) out.push(`secondary ${secondary} > ${ADMIN_PAGE_HEADER_MAX_SECONDARY}`);
  return out;
}

type AdminPageHeaderBase = {
  backHref?: string;
  /** h1. 기본값은 `sam-text-page-title`(약 20px) */
  titleClassName?: string;
  /** 설명 문단. 기본값 `sam-text-body` */
  descriptionClassName?: string;
  /** S1 오른쪽 버튼 자리 — 주 1 · 보조 2 까지 */
  actions?: AdminPageHeaderActions;
};

export type AdminPageHeaderProps = AdminPageHeaderBase &
  (
    | {
        titleKey: MessageKey;
        descriptionKey?: MessageKey;
        /** `tr`/`t` 결과 등 — `tt`로 보조 번역(레거시 한글 소스) */
        description?: string;
        title?: never;
      }
    | {
        title: string;
        description?: string;
        titleKey?: never;
        descriptionKey?: never;
      }
  );

export function AdminPageHeader(props: AdminPageHeaderProps) {
  const { tt, t } = useI18n();
  const {
    backHref,
    actions,
    titleClassName = "sam-text-page-title font-semibold text-sam-fg",
    descriptionClassName = "mt-1 font-normal text-sam-muted sam-text-body",
  } = props;

  const resolvedTitle =
    "titleKey" in props && props.titleKey !== undefined ? t(props.titleKey) : tt(props.title);

  const resolvedDescription = (() => {
    if ("descriptionKey" in props && props.descriptionKey !== undefined) {
      return t(props.descriptionKey);
    }
    if ("description" in props && props.description !== undefined) {
      return tt(props.description);
    }
    return undefined;
  })();

  if (process.env.NODE_ENV !== "production") {
    const problems = adminPageHeaderActionProblems(actions);
    if (problems.length) console.warn(`[AdminPageHeader] actions over limit (S1): ${problems.join(", ")}`);
  }

  const secondary = presentSecondary(actions);
  const hasPrimary = Children.toArray(actions?.primary).length > 0;

  return (
    <div
      className="mb-4 flex flex-col gap-3 min-[600px]:flex-row min-[600px]:items-start"
      data-admin-page-header="1"
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-start gap-3">
        {backHref ? <AppBackButton backHref={backHref} ariaLabel={t("admin_back_to_list")} className="sector-header-back--touch -ml-3" /> : null}
        <div className="min-w-0 flex-1">
          <h1 className={titleClassName}>{resolvedTitle}</h1>
          {resolvedDescription !== undefined ? (
            <p className={descriptionClassName}>{resolvedDescription}</p>
          ) : null}
        </div>
      </div>
      {hasPrimary || secondary.length > 0 ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2" data-admin-page-header-actions="1">
          {secondary.map((node, i) => (
            <span key={i} className="contents" data-admin-page-header-secondary="1">
              {node}
            </span>
          ))}
          {hasPrimary ? (
            <span className="contents" data-admin-page-header-primary="1">
              {actions?.primary}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
