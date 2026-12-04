"use client";

/**
 * 정보 공유 글 조회·공감 「더하기」 시트 (docs/audit/info-share-read-audit-2026-12-05.md §8 · Owner 2026-12-05).
 * 숫자를 직접 정하지 않는다 — 고른 글마다 랜덤(최소~최대) 또는 같은 수를 기존 수에 더한다.
 * 미리보기 표(지금 → 바뀐 뒤 (+N)) · [다시 뽑기] · 적용은 미리보기 숫자 그대로 서버 1회.
 */
import { useCallback, useMemo, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { formatAdminNumber } from "@/lib/admin/ui-standard/admin-format";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { COMMUNITY_TD, CommunityActionSheet, CommunityFilterField, CommunitySelect, CommunityTable } from "@/components/admin/community/kit/CommunityAdminKit";
import { communityJsonFetch, communityPostErrorText } from "@/components/admin/community/posts/community-post-admin-shared";
import {
  COMMUNITY_POST_COUNT_ADD_MAX_DELTA,
  buildCountAddPreview,
  type CountAddMode,
  type CountAddPostInput,
  type CountAddTarget,
} from "@/lib/admin/community-admin/community-post-count-add";

export type CommunityPostCountAddRow = {
  id: string;
  title?: string | null;
  view_count?: number | null;
  like_count?: number | null;
  view_count_added?: number | null;
  like_count_added?: number | null;
};

const INPUT =
  "w-24 rounded-ui-rect border border-sam-border bg-sam-surface px-2.5 py-1.5 text-[13px] tabular-nums text-sam-fg outline-none focus:border-sam-primary";

function num(v: number | null | undefined): number {
  const n = Number(v ?? 0);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function signed(n: number): string {
  return n > 0 ? `+${formatAdminNumber(n)}` : n < 0 ? `−${formatAdminNumber(-n)}` : "±0";
}

export function CommunityPostCountAddSheet({
  rows,
  onClose,
  onDone,
}: {
  rows: readonly CommunityPostCountAddRow[];
  onClose: () => void;
  onDone: (applied: number) => void;
}) {
  const { t, language } = useI18n();
  const [target, setTarget] = useState<CountAddTarget>("view");
  const [mode, setMode] = useState<CountAddMode>("random");
  const [min, setMin] = useState(10);
  const [max, setMax] = useState(50);
  const [seed, setSeed] = useState(0);

  /** 부모가 다시 그려도(새 배열) 미리보기가 다시 뽑히지 않게 — 글 id·숫자가 같으면 같은 입력 */
  const inputsKey = rows
    .map((r) => `${r.id}:${num(r.view_count)}:${num(r.view_count_added)}:${num(r.like_count)}:${num(r.like_count_added)}`)
    .join("|");
  const inputs: CountAddPostInput[] = useMemo(
    () =>
      rows.map((r) => ({
        id: r.id,
        viewActual: num(r.view_count),
        viewAdded: num(r.view_count_added),
        likeActual: num(r.like_count),
        likeAdded: num(r.like_count_added),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- inputsKey 가 rows 의 값 전부
    [inputsKey]
  );

  /** 미리보기는 조건·「다시 뽑기」 때만 새로 뽑는다 */
  const preview = useMemo(
    () => buildCountAddPreview(inputs, { target, mode, min, max }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- seed = 「다시 뽑기」
    [inputs, target, mode, min, max, seed]
  );

  const titleOf = useCallback(
    (id: string) => String(rows.find((r) => r.id === id)?.title ?? "").trim().slice(0, 30) || t("admin_community_posts_untitled"),
    [rows, t]
  );

  const changed = preview.filter((p) => p.viewDelta !== 0 || p.likeDelta !== 0);
  const showView = target === "view" || target === "both";
  const showLike = target === "like" || target === "both";
  const rangeOk = mode === "fixed" ? min > 0 : max > 0;

  const submit = async (reason: string) => {
    const res = await communityJsonFetch<{ items?: unknown[] }>("/api/admin/community/engine/posts/counts", {
      method: "POST",
      body: {
        reason,
        items: changed.map((p) => ({ post_id: p.id, view_delta: p.viewDelta, like_delta: p.likeDelta })),
      },
    });
    if (!res.ok) {
      if (res.status === 403) return { ok: false as const, status: 403, code: res.code };
      return {
        ok: false as const,
        status: res.status === 404 ? 404 : 400,
        code: res.code,
        message: communityPostErrorText(res.code, language),
      };
    }
    onDone(changed.length);
    return { ok: true as const };
  };

  const clampInput = (v: string) => Math.max(0, Math.min(COMMUNITY_POST_COUNT_ADD_MAX_DELTA, Math.floor(Number(v) || 0)));

  return (
    <CommunityActionSheet
      title={t("admin_info_share_counts_title", { n: rows.length })}
      rows={[]}
      notice={t("admin_info_share_counts_notice")}
      reason={{ minLength: 2, placeholder: t("admin_info_share_counts_reason_placeholder") }}
      ready={rangeOk && changed.length > 0}
      confirmLabel={t("admin_info_share_counts_confirm", { n: changed.length })}
      onSubmit={submit}
      onClose={onClose}
      onSettled={() => onClose()}
    >
      <div className="flex flex-wrap items-end gap-3" data-community-count-add-form="1">
        <CommunityFilterField label={t("admin_info_share_counts_target")}>
          <CommunitySelect
            value={target}
            onChange={(v) => setTarget(v as CountAddTarget)}
            options={[
              { value: "view", label: t("admin_info_share_counts_target_view") },
              { value: "like", label: t("admin_info_share_counts_target_like") },
              { value: "both", label: t("admin_info_share_counts_target_both") },
            ]}
          />
        </CommunityFilterField>
        <CommunityFilterField label={t("admin_info_share_counts_mode")}>
          <CommunitySelect
            value={mode}
            onChange={(v) => setMode(v as CountAddMode)}
            options={[
              { value: "random", label: t("admin_info_share_counts_mode_random") },
              { value: "fixed", label: t("admin_info_share_counts_mode_fixed") },
              { value: "subtract", label: t("admin_info_share_counts_mode_subtract") },
            ]}
          />
        </CommunityFilterField>
        {mode === "fixed" ? (
          <CommunityFilterField label={t("admin_info_share_counts_amount")}>
            <input type="number" min={0} inputMode="numeric" className={INPUT} value={min} onChange={(e) => setMin(clampInput(e.target.value))} />
          </CommunityFilterField>
        ) : (
          <>
            <CommunityFilterField label={t("admin_info_share_counts_min")}>
              <input type="number" min={0} inputMode="numeric" className={INPUT} value={min} onChange={(e) => setMin(clampInput(e.target.value))} />
            </CommunityFilterField>
            <CommunityFilterField label={t("admin_info_share_counts_max")}>
              <input type="number" min={0} inputMode="numeric" className={INPUT} value={max} onChange={(e) => setMax(clampInput(e.target.value))} />
            </CommunityFilterField>
            <AdminActionButton variant="secondary" size="sm" onClick={() => setSeed((s) => s + 1)} data-community-count-add-reroll="1">
              {t("admin_info_share_counts_reroll")}
            </AdminActionButton>
          </>
        )}
      </div>
      <div className="mt-3 max-h-[40vh] overflow-auto" data-community-count-add-preview="1">
        <CommunityTable
          head={[
            t("admin_info_share_counts_col_post"),
            ...(showView ? [t("admin_info_share_counts_col_views")] : []),
            ...(showLike ? [t("admin_info_share_counts_col_likes")] : []),
          ]}
        >
          {preview.map((p) => (
            <tr key={p.id} className="border-b border-sam-border-soft">
              <td className={`${COMMUNITY_TD} max-w-[14rem] truncate text-sam-fg`}>{titleOf(p.id)}</td>
              {showView ? (
                <td className={`${COMMUNITY_TD} whitespace-nowrap tabular-nums text-sam-fg`}>
                  {formatAdminNumber(p.viewBefore)} → <b>{formatAdminNumber(p.viewAfter)}</b>{" "}
                  <span className="text-sam-muted">({signed(p.viewDelta)})</span>
                </td>
              ) : null}
              {showLike ? (
                <td className={`${COMMUNITY_TD} whitespace-nowrap tabular-nums text-sam-fg`}>
                  {formatAdminNumber(p.likeBefore)} → <b>{formatAdminNumber(p.likeAfter)}</b>{" "}
                  <span className="text-sam-muted">({signed(p.likeDelta)})</span>
                </td>
              ) : null}
            </tr>
          ))}
        </CommunityTable>
      </div>
    </CommunityActionSheet>
  );
}
