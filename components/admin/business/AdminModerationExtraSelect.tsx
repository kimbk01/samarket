"use client";

/**
 * 매장 리뷰·신고·문의 목록 거름의 도메인 선택 (평점 · 사유 · 유형) — `AdminFilterBar` children 자리.
 * 값은 `useAdminListQuery` 추가 키(주소)에 둔다 (DIPICK 어드민 감사 v2 매장-8).
 */
export function AdminModerationExtraSelect({
  label,
  allLabel,
  value,
  options,
  onChange,
}: {
  label: string;
  allLabel: string;
  value: string;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <label className="flex flex-col gap-1 text-[12px] font-medium text-sam-muted">
      {label}
      <select
        className="h-10 min-w-0 rounded-ui-rect border border-sam-border bg-sam-surface px-2 text-[16px] text-sam-fg"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">{allLabel}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}
