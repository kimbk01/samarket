/**
 * Admin Data Reset — UI capability vs Production policy exposure.
 * Server execute remains authoritative; this only prevents UX false-availability.
 *
 * Does not change planner/execute contracts.
 */

import {
  isDataResetProductionScopeEnabled,
  resolveDataResetProductionScopeKey,
  type DataResetProductionEnableDecision,
  DATA_RESET_PRODUCTION_ENABLE_MATRIX,
} from "@/lib/admin/data-reset/production-enable-policy";
import type { DataResetDomain, DataResetScope } from "@/lib/admin/data-reset/types";
import type { MessageKey } from "@/lib/i18n/message-key";

export type DataResetUiExecutePosture =
  | "available_when_execute_opt_in"
  | "preview_only"
  | "blocked";

export type DataResetUiCapability = {
  domain: DataResetDomain;
  scope: DataResetScope;
  subtype: string | null;
  productionKey: string | null;
  productionEnable: DataResetProductionEnableDecision | "unknown";
  /** Preview API may still run; UI should not imply execute readiness. */
  previewAllowed: boolean;
  executePosture: DataResetUiExecutePosture;
  /** 운영자 안내 문구 카탈로그 키 (감사 v3 6-5 — 언어별 짝 대신 키) */
  reasonKey: MessageKey;
};

function matrixDecision(input: {
  domain: DataResetDomain;
  scope: DataResetScope;
  subtype?: string | null;
}): {
  key: string | null;
  productionEnable: DataResetProductionEnableDecision | "unknown";
} {
  const key = resolveDataResetProductionScopeKey(input);
  if (!key) return { key: null, productionEnable: "unknown" };
  const row = DATA_RESET_PRODUCTION_ENABLE_MATRIX.find((r) => r.key === key);
  return { key, productionEnable: row?.productionEnable ?? "unknown" };
}

/**
 * Resolve operator-facing UI posture for a domain/scope selection.
 * Mirrors Production allowlist + hard locks (finance/auth/L2).
 */
export function resolveDataResetUiCapability(input: {
  domain: DataResetDomain;
  scope: DataResetScope;
  subtype?: string | null;
}): DataResetUiCapability {
  const subtype = String(input.subtype ?? "").trim() || null;
  const { key, productionEnable } = matrixDecision({
    domain: input.domain,
    scope: input.scope,
    subtype,
  });

  const base = {
    domain: input.domain,
    scope: input.scope,
    subtype,
    productionKey: key,
    productionEnable,
    previewAllowed: true as boolean,
  };

  // Finance hard reset — preview only forever on this path.
  if (input.domain === "finance") {
    return {
      ...base,
      executePosture: "preview_only",
      reasonKey: "admin_data_reset_reason_finance_preview_only",
    };
  }

  // Member auth purge — LOCKED.
  if (
    input.domain === "member" &&
    (subtype === "auth_delete" || subtype === "full_user")
  ) {
    return {
      ...base,
      executePosture: "blocked",
      reasonKey: "admin_data_reset_reason_account_delete_excluded",
    };
  }

  // L2 Production scopes — SERVER_REAUTH_NOT_IMPLEMENTED (allowlist BLOCKED).
  if (
    (input.domain === "chat" && input.scope === "type") ||
    (input.domain === "friend" && input.scope === "user")
  ) {
    return {
      ...base,
      executePosture: "blocked",
      reasonKey: "admin_data_reset_reauth_required",
    };
  }

  // Explicit Production matrix BLOCKED / EXCLUDED.
  if (productionEnable === "BLOCKED" || productionEnable === "EXCLUDED") {
    return {
      ...base,
      executePosture: "blocked",
      reasonKey: "admin_data_reset_reason_unavailable_production",
    };
  }

  // Full — preview preserved; destructive runtime NOT_PROVEN (do not market as proven).
  if (input.domain === "full") {
    return {
      ...base,
      executePosture: "available_when_execute_opt_in",
      reasonKey: "admin_data_reset_full_reset_high_risk",
    };
  }

  // Domain-all / HIGH (L3 confirmation) — policy may ENABLE, but no safe empty Production target.
  if (input.scope === "all") {
    return {
      ...base,
      executePosture: "available_when_execute_opt_in",
      reasonKey: "admin_data_reset_all_scope_live_data",
    };
  }

  // Allowlisted singles / gated scopes — execute only when Production EXECUTE opt-in.
  const enabled = isDataResetProductionScopeEnabled({
    domain: input.domain,
    scope: input.scope,
    subtype,
  });
  if (!enabled && key) {
    return {
      ...base,
      executePosture: "blocked",
      reasonKey: "admin_data_reset_reason_unavailable_production",
    };
  }

  return {
    ...base,
    executePosture: "available_when_execute_opt_in",
    reasonKey: "admin_data_reset_reason_production_locked",
  };
}

/** True when UI must not offer Execute even if a crafted plan claimed executeAllowed. */
export function dataResetUiExecuteBlocked(cap: DataResetUiCapability): boolean {
  return cap.executePosture === "blocked" || cap.executePosture === "preview_only";
}
