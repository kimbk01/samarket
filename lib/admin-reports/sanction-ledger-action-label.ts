/**
 * 제재 기록 「처리」 칸 번역 — 제재 기록(`/admin/reports/log`)과 회원 상세 「제재」 탭이 같은 함수를 쓴다
 * (어드민 감사 5단계 재감사 2026-12-03). 원장마다 처리 코드 어휘가 달라(같은 `warn` 도 신고 처리·계정 조치·모임 제재가 다름)
 * 원장(source) + 코드로 키를 정한다. 모르는 코드는 원문을 본문으로 쓰지 않고 「기타 처리」 + 코드(작게)로 보인다.
 * 순수 함수 (client-safe).
 *
 * 어휘 근거 (마이그레이션 CHECK):
 *   report_actions.action_type — reject · resolve · warn · chat_ban · product_hide · account_suspend · account_ban · trade_restriction (20271031090000)
 *   sanctions.sanction_type — warning · chat_ban · temp_suspend · permanent_ban · community_restriction · trade_restriction,
 *     restriction — community: post · comment · all / trade: post · chat · all (20270522120300)
 *   user_moderation_events.action — warn · suspend · ban · restore · soft_delete · hard_delete · purge (20260614120000 · 20260614210000)
 *   moim_sanctions.level — unlist · warn · block · content_hide · user_restrict (20271112210000)
 *   ad_sanction_events — 처리 칸이 따로 없다: 행 1개 = 「정책 위반으로 광고 종료」 1건(20271201120000 · sanction-end.ts).
 *     reason_code(false_ad …)는 사유다 → 사유 칸.
 */
import type { MessageKey } from "@/lib/i18n/messages";
import { REPORT_ACTION_TYPE_KEYS } from "@/lib/admin-reports/report-admin-i18n-keys";
import type { AdminSanctionLedgerRow, SanctionLedgerSource } from "@/lib/admin-reports/admin-sanction-ledger-query";
import { AD_SANCTION_REASON_LABEL_KEY, isAdSanctionReasonCode } from "@/lib/ads/sanctions/sanction-contract";

/** 광고 제재 원장 행의 처리 코드 (ad_sanction_events 는 「제재 종료」 하나뿐) */
export const SANCTION_LEDGER_AD_ACTION = "ad_sanction_end" as const;

const REPORT_EXTRA_KEYS: Record<string, MessageKey> = {
  resolve: "admin_report_status_resolved",
  trade_restriction: "admin_trade_restriction",
};

const SANCTION_TYPE_KEYS: Record<string, MessageKey> = {
  warning: "admin_rec_mon_summary_warning",
  chat_ban: "admin_chat_ban",
  temp_suspend: "admin_temporary_suspension",
  permanent_ban: "admin_report_sanction_btn_ban",
  community_restriction: "admin_community_restriction",
  trade_restriction: "admin_trade_restriction",
};

const RESTRICTION_KEYS: Record<string, Record<string, MessageKey>> = {
  community_restriction: {
    post: "admin_community_restrict_scope_post",
    comment: "admin_community_restrict_scope_comment",
    all: "admin_community_restrict_scope_all",
  },
  trade_restriction: {
    post: "admin_trade_restrict_scope_post",
    chat: "admin_sanction_ledger_scope_chat",
    all: "admin_trade_restrict_scope_all",
  },
};

const MODERATION_KEYS: Record<string, MessageKey> = {
  warn: "admin_rec_mon_summary_warning",
  suspend: "admin_account_suspended",
  ban: "admin_account_banned",
  restore: "admin_account_restored",
  soft_delete: "admin_soft_delete",
  hard_delete: "admin_hard_delete",
  purge: "admin_purge",
};

const MOIM_LEVEL_KEYS: Record<string, MessageKey> = {
  unlist: "admin_moim_level_unlist",
  warn: "admin_moim_level_warn",
  block: "admin_moim_level_block",
  content_hide: "admin_moim_level_content_hide",
  user_restrict: "admin_moim_level_user_restrict",
};

export type SanctionLedgerActionKeys = {
  /** 본문 키 (모르면 `admin_sanction_ledger_action_other`) */
  key: MessageKey;
  /** 제한 범위 키 (sanctions `종류:범위`) */
  restrictionKey: MessageKey | null;
  /** 번역하지 못한 코드 — 화면은 본문 옆에 작게 */
  unknownCode: string | null;
};

const OTHER: MessageKey = "admin_sanction_ledger_action_other";

export function resolveSanctionLedgerActionKeys(
  source: SanctionLedgerSource | undefined,
  code: string
): SanctionLedgerActionKeys {
  const raw = String(code ?? "").trim();
  const unknown = (): SanctionLedgerActionKeys => ({ key: OTHER, restrictionKey: null, unknownCode: raw || null });
  switch (source ?? "report_actions") {
    case "report_actions": {
      const key = REPORT_ACTION_TYPE_KEYS[raw] ?? REPORT_EXTRA_KEYS[raw];
      return key ? { key, restrictionKey: null, unknownCode: null } : unknown();
    }
    case "sanctions": {
      const [kind = "", restriction] = raw.split(":");
      const key = SANCTION_TYPE_KEYS[kind];
      if (!key) return unknown();
      if (!restriction) return { key, restrictionKey: null, unknownCode: null };
      const rk = RESTRICTION_KEYS[kind]?.[restriction];
      return rk ? { key, restrictionKey: rk, unknownCode: null } : { key, restrictionKey: null, unknownCode: raw };
    }
    case "user_moderation_events": {
      const key = MODERATION_KEYS[raw];
      return key ? { key, restrictionKey: null, unknownCode: null } : unknown();
    }
    case "moim_sanctions": {
      const key = MOIM_LEVEL_KEYS[raw];
      return key ? { key, restrictionKey: null, unknownCode: null } : unknown();
    }
    case "ad_sanction_events":
      return raw === SANCTION_LEDGER_AD_ACTION
        ? { key: "admin_sanction_ledger_ad_sanction_end", restrictionKey: null, unknownCode: null }
        : unknown();
    default:
      return unknown();
  }
}

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

/** 화면 문자열 — `text` 본문 + `unknownCode`(있으면 작게 같이 보인다) */
export function formatSanctionLedgerAction(
  t: Translate,
  source: SanctionLedgerSource | undefined,
  code: string
): { text: string; unknownCode: string | null } {
  const k = resolveSanctionLedgerActionKeys(source, code);
  const action = t(k.key);
  const text = k.restrictionKey ? t("admin_sanction_ledger_action_scope", { action, scope: t(k.restrictionKey) }) : action;
  return { text, unknownCode: k.unknownCode };
}

/**
 * 사유 칸 — 광고 제재 줄은 사유 코드(false_ad …)를 광고 사유 문구로, 그 밖은 기존처럼 코드·본문(신고 사유 코드는 원장 값 그대로).
 * `order` = 어느 쪽을 먼저 쓰는지 (제재 기록 = 코드 먼저 · 회원 탭 = 본문 먼저 — 예전 화면 순서 유지).
 */
export function sanctionLedgerReasonText(
  t: Translate,
  r: Pick<AdminSanctionLedgerRow, "source" | "reason_code" | "reason_text">,
  order: "code_first" | "text_first" = "code_first"
): string {
  if (r.source === "ad_sanction_events" && isAdSanctionReasonCode(r.reason_code)) {
    const label = t(AD_SANCTION_REASON_LABEL_KEY[r.reason_code]);
    return r.reason_text ? `${label} · ${r.reason_text}` : label;
  }
  const a = order === "code_first" ? r.reason_code : r.reason_text;
  const b = order === "code_first" ? r.reason_text : r.reason_code;
  return a || b || "—";
}
