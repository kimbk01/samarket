
export const TRADE_FLOW_ADMIN_REASON_MIN_LENGTH = 2;

export function parseTradeFlowAdminReason(value: unknown): string | null {
  const reason = typeof value === "string" ? value.trim() : "";
  return reason.length >= TRADE_FLOW_ADMIN_REASON_MIN_LENGTH ? reason.slice(0, 500) : null;
}
