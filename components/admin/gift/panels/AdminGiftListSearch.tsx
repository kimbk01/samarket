"use client";

import { useEffect, useState } from "react";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { Sam } from "@/lib/ui/css-vars";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";

/** 상품권 관리 목록 검색 칸 (플랫폼 감사 v3 §3-4 — 서버 쪽 검색). [검색] 또는 Enter 때만 `onSubmit`. */
export function AdminGiftListSearch({
  ko,
  value,
  placeholder,
  onSubmit,
}: {
  ko: boolean;
  value: string;
  placeholder: string;
  onSubmit: (q: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <form
      className="flex min-w-0 flex-1 gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(draft.trim());
      }}
    >
      <input
        className={`${Sam.input.base} min-h-[40px] min-w-[140px] flex-1 text-sm`}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        placeholder={placeholder}
        data-admin-gift-list-search="1"
      />
      <AdminActionButton type="submit" variant="secondary">
        {adminCta("search", ko)}
      </AdminActionButton>
    </form>
  );
}
