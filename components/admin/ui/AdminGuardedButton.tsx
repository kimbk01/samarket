"use client";

/**
 * 어드민 감사 7단계 S6 — 권한이 필요한 쓰기 버튼의 표준 감싸개.
 * 권한이 없으면 버튼을 **숨기지 않고 끄고**, 이유(「「재무」 권한이 필요합니다.」 — 권한 이름 키 `admin_perm_*`)를
 * `title` 로 보이고, `showReason` 이면 버튼 옆에 보조 문구로도 쓴다. 눌림은 `useAdminWriteGuard().guard()` 로 한 번 더 막는다.
 * 판정 기준 = 접근표 `action` 요구 권한(`guardPath`) — 서버 가드와 같은 키.
 */

import type { ComponentProps } from "react";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { useAdminWriteGuard } from "@/components/admin/access/use-admin-route-access";

export type AdminGuardedButtonProps = ComponentProps<typeof AdminActionButton> & {
  /**
   * 접근표 경로 — 이 경로의 `action` 요구 권한으로 판정.
   * `null` = 이 화면 변형에는 권한 판정이 없음(같은 버튼을 판정 없이 그린다 — 예: 회원 공지/매장 공지를 같이 쓰는 폼).
   */
  guardPath: string | null;
  /** 꺼졌을 때 이유를 버튼 옆 보조 문구로도 보인다 (기본: title 만) */
  showReason?: boolean;
  /**
   * 서버가 가드 두 개를 차례로 거치는 쓰기(예: 포인트 충전 승인 = point 범위 가드 + 돈 처리 재무 가드)의 두 번째 판정 경로.
   * 둘 다 허용일 때만 켜진다. 이유는 먼저 막힌 쪽을 보인다.
   */
  requireAlso?: string;
};

export function AdminGuardedButton({ guardPath, showReason, requireAlso, ...rest }: AdminGuardedButtonProps) {
  if (guardPath === null) return <AdminActionButton {...rest} />;
  return <GuardedButton guardPath={guardPath} showReason={showReason} requireAlso={requireAlso} {...rest} />;
}

function GuardedButton({
  guardPath,
  showReason = false,
  requireAlso,
  disabled,
  onClick,
  title,
  ...rest
}: AdminGuardedButtonProps & { guardPath: string }) {
  const writeGuard = useAdminWriteGuard(guardPath);
  const alsoGuard = useAdminWriteGuard(requireAlso ?? guardPath);
  const gp = writeGuard.buttonProps.disabled ? writeGuard.buttonProps : alsoGuard.buttonProps;
  const button = (
    <AdminActionButton
      {...rest}
      disabled={disabled === true || gp.disabled}
      title={gp.title ?? title}
      aria-description={gp["aria-description"]}
      data-admin-permission-denied={gp["data-admin-permission-denied"]}
      onClick={(e) => {
        if (!writeGuard.guard() || !alsoGuard.guard()) return;
        onClick?.(e);
      }}
    />
  );
  if (!showReason || !gp.title) return button;
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {button}
      <span className="text-[12px] text-sam-muted" data-admin-permission-reason="1">
        {gp.title}
      </span>
    </span>
  );
}
