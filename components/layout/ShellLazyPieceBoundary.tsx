"use client";

import { Component, type ReactNode } from "react";
import { noteEntryFailure } from "@/lib/telemetry/entry-telemetry.client";

/**
 * 화면 틀(셸) 안 지연 조각 오류 경계 — 설계 `app-resume-nav-flicker-design-2026-12-04` 2-5 (감사 B4).
 * 지연 조각(하단 디픽 버튼·거래 허브 떠 있는 바·라운지 미리받기)이 실패하면 예전에는 하단 메뉴까지 덮는 루트 오류 화면이 떴다.
 * 이제 그 조각만 비우고 기록(`shell_piece_error`)을 남긴다. 조각 실패 새로고침 시점은 기존 화면 밖 조각 실패 정책 그대로
 * (`background-chunk-failure` — 이 경계는 새로고침하지 않는다).
 */
export class ShellLazyPieceBoundary extends Component<{ name: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: unknown): void {
    console.error(`[shell-lazy-piece] ${this.props.name}`, error);
    noteEntryFailure("shell_piece_error");
  }

  render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}
