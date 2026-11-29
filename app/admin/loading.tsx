/** Shell은 유지 — 본문만 얇은 진행(전면 스켈레톤으로 화면을 비우지 않음) */
export default function AdminRouteLoading() {
  return (
    <div className="flex min-h-[40vh] flex-col gap-2" aria-busy="true" aria-live="polite" data-admin-route-loading="thin">
      <div className="h-1 w-full overflow-hidden rounded-ui-rect bg-sam-surface-muted">
        <div className="h-full w-1/3 animate-pulse rounded-ui-rect bg-[var(--admin-console-accent,#0B421A)]/40" />
      </div>
      <p className="text-[12px] text-[var(--admin-console-muted)]">…</p>
    </div>
  );
}
