/** RPC 함수가 아직 운영 DB 에 없음 (마이그레이션 적용 전) — 호출부는 예전 조회로 대체한다. */
export function isMissingRpcError(err: { message?: string; code?: string } | null | undefined): boolean {
  if (!err) return false;
  return (
    err.code === "PGRST202" ||
    err.code === "42883" ||
    /could not find the function|function .* does not exist/i.test(String(err.message ?? ""))
  );
}
