import { moimCls } from "@/components/moim/moim-classes";

/**
 * 모임 목록 대기 — 정지 그림(깜빡임 없음). 모임 첫 화면 자리(`MoimHubFirstFold`)·모임 화면 자체 대기가 같은 부품을 쓴다
 * (전체 감사 `docs/audit/hub-entry-full-audit-2026-12-05.md` C5·L8 · Owner 「승인, 구현」 2026-12-05 — 예전 깜빡이는 막대 제거).
 * 가벼운 부품 — 하단 탭 뼈대에서도 부르므로 `moim-ui`(알림창 등)를 끌어오지 않는다.
 */
export function MoimListSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="grid gap-2 px-4" aria-hidden>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className={`${moimCls.card} flex gap-3 p-3`}>
          <div className="h-14 w-14 shrink-0 rounded-ui-rect bg-sam-surface-muted" />
          <div className="flex min-w-0 flex-1 flex-col gap-2 pt-1">
            <div className="h-3.5 w-2/3 rounded-ui-rect bg-sam-surface-muted" />
            <div className="h-3 w-1/2 rounded-ui-rect bg-sam-surface-muted" />
          </div>
        </div>
      ))}
    </div>
  );
}
