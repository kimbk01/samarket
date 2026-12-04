/**
 * DIBAY Data Reset SSOT — plan hash · one-time token (server only).
 * `types.ts` 에서 옮김 (재감사 v2 §4-10): 거래 대시보드(클라이언트)가 `types.ts` 의 경로 상수를 import 해서
 * node:crypto → crypto-browserify 폴리필이 `/admin/trade` 청크에 실렸다. 해시는 서버에서만 계산한다.
 */
import { createHash } from "node:crypto";

export function hashDataResetPayload(payload: unknown): string {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 24);
}

export function issueDataResetOneTimeToken(input: {
  planId: string;
  planHash: string;
  actorUserId: string;
}): string {
  return hashDataResetPayload({
    kind: "data_reset_ot",
    planId: input.planId,
    planHash: input.planHash,
    actorUserId: input.actorUserId,
  });
}

export function verifyDataResetOneTimeToken(
  token: string,
  input: { planId: string; planHash: string; actorUserId: string }
): boolean {
  const expected = issueDataResetOneTimeToken(input);
  return Boolean(token) && token === expected;
}
