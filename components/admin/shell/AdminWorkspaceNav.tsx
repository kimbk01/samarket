"use client";

import Link from "next/link";
import { Fragment, useEffect, useRef, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { AdminWorkspaceDescriptor } from "@/lib/admin/admin-workspace-routing";

export function AdminWorkspaceNav({
  workspaces,
  activeId,
  onNavigate,
}: {
  workspaces: AdminWorkspaceDescriptor[];
  activeId: string;
  onNavigate?: (path: string, workspaceId?: string) => void;
}) {
  const { t } = useI18n();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  /**
   * 실제로 가려진 탭 id (감사 UX-02). 화면 폭 구간(xl)으로 추정하지 않고 탭 줄의 실제 넘침을 잰다 —
   * 예전에는 1280px 이상에서 「더보기」를 숨겨 1280~1919px 에서 가려진 탭으로 갈 방법이 없었다.
   */
  const [hiddenIds, setHiddenIds] = useState<string[]>([]);

  useEffect(() => {
    const root = scrollerRef.current;
    if (!root) return;
    const measure = () => {
      const box = root.getBoundingClientRect();
      const next: string[] = [];
      root.querySelectorAll<HTMLElement>("[data-admin-workspace-id]").forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.right > box.right + 1 || r.left < box.left - 1) next.push(el.dataset.adminWorkspaceId ?? "");
      });
      setHiddenIds((prev) => (prev.join("|") === next.join("|") ? prev : next));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(root);
    root.addEventListener("scroll", measure, { passive: true });
    return () => {
      ro.disconnect();
      root.removeEventListener("scroll", measure);
    };
  }, [workspaces]);

  const overflow = hiddenIds.length > 0;
  const hiddenWorkspaces = workspaces.filter((ws) => hiddenIds.includes(ws.id));

  useEffect(() => {
    const root = scrollerRef.current;
    if (!root) return;
    const active = root.querySelector<HTMLElement>('[aria-selected="true"]');
    active?.scrollIntoView({ inline: "nearest", block: "nearest", behavior: "smooth" });
  }, [activeId, workspaces.length]);

  return (
    <div className="admin-workspace-nav relative flex min-w-0 flex-1 items-center gap-1">
      <div
        ref={scrollerRef}
        className="admin-workspace-nav__scroll flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto overscroll-x-contain [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        role="tablist"
        aria-label={t("admin_shell_workspace_nav")}
      >
        {workspaces.map((ws, i) => {
          const active = ws.id === activeId;
          // 어드민 감사 4단계 §1-2: 묶음(DIBAY 공통 | 서비스)이 시작되는 자리에 묶음 이름, 두 번째 묶음부터 구분선
          const groupStart = i === 0 || workspaces[i - 1]?.group !== ws.group;
          return (
            <Fragment key={ws.key}>
              {groupStart ? (
                <span
                  role="presentation"
                  data-admin-workspace-group={ws.group}
                  className={[
                    "admin-workspace-nav__group shrink-0 whitespace-nowrap px-1.5 text-[11px] font-semibold leading-5 text-[var(--admin-console-muted)]",
                    i > 0 ? "ml-1.5 border-l border-[var(--admin-console-border)] pl-3" : "",
                  ].join(" ")}
                >
                  {t(ws.group === "service" ? "admin_shell_workspace_group_service" : "admin_shell_workspace_group_common")}
                </span>
              ) : null}
              <Link
                href={ws.rootPath}
                prefetch={false}
                role="tab"
                aria-selected={active}
                data-admin-workspace-id={ws.id}
                className={[
                  "admin-workspace-nav__tab shrink-0 whitespace-nowrap rounded-sm px-3 py-2 text-[13px] font-semibold leading-5 tracking-wide transition-colors min-h-9 inline-flex items-center",
                  active
                    ? "admin-workspace-nav__tab--active"
                    : "admin-workspace-nav__tab--idle",
                ].join(" ")}
                onClick={() => onNavigate?.(ws.rootPath, ws.id)}
              >
                {t(ws.titleKey)}
              </Link>
            </Fragment>
          );
        })}
      </div>
      {overflow ? (
        <div className="relative shrink-0">
          <button
            type="button"
            className="admin-workspace-nav__more inline-flex h-8 items-center rounded-sm border border-[var(--admin-console-border)] bg-[var(--admin-console-surface)] px-2 text-xs font-semibold text-[var(--admin-console-fg)]"
            aria-expanded={menuOpen}
            aria-haspopup="listbox"
            onClick={() => setMenuOpen((v) => !v)}
          >
            {t("admin_shell_workspace_more")}
          </button>
          {menuOpen ? (
            <ul
              className="absolute right-0 top-full z-40 mt-1 max-h-72 w-56 overflow-y-auto rounded-sm border border-[var(--admin-console-border)] bg-[var(--admin-console-surface)] py-1 shadow-md"
              role="listbox"
            >
              {hiddenWorkspaces.map((ws) => (
                <li key={`more-${ws.key}`}>
                  <Link
                    href={ws.rootPath}
                    prefetch={false}
                    className={[
                      "block truncate px-3 py-2 text-sm",
                      ws.id === activeId
                        ? "bg-[var(--admin-console-active-bg)] font-semibold text-[var(--admin-console-accent)]"
                        : "text-[var(--admin-console-fg)] hover:bg-[var(--admin-console-hover)]",
                    ].join(" ")}
                    onClick={() => {
                      onNavigate?.(ws.rootPath, ws.id);
                      setMenuOpen(false);
                    }}
                  >
                    {t(ws.titleKey)}
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
