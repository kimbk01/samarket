/**
 * PATCH /api/admin/community/philife-neighborhood-section — writable field plan.
 *
 * CONTRACT:
 * - `show_neighbor_only_filter` (「관심이웃만 보기」 띠 켜기·끄기) 만 저장한다.
 * - 옛 `show_all_feed_tab` 은 앱이 읽지 않는 죽은 설정이라 코드에서 지웠다(정보 공유 6단계 F3) — 보내도 무시한다.
 *   DB(`admin_settings.value_json`)에 남은 옛 키는 지우지 않는다(병합 저장이 그대로 둔다).
 */

export type PhilifeNeighborhoodSectionPatchBody = {
  show_neighbor_only_filter?: unknown;
};

export type PhilifeNeighborhoodSectionPatchPlan =
  | { ok: false; error: "show_neighbor_only_filter_required" }
  | {
      ok: true;
      /** Fields to merge into admin_settings value_json */
      write: { show_neighbor_only_filter: boolean };
    };

export function planPhilifeNeighborhoodSectionPatch(
  body: PhilifeNeighborhoodSectionPatchBody
): PhilifeNeighborhoodSectionPatchPlan {
  if (typeof body.show_neighbor_only_filter !== "boolean") {
    return { ok: false, error: "show_neighbor_only_filter_required" };
  }
  return { ok: true, write: { show_neighbor_only_filter: body.show_neighbor_only_filter } };
}
