/**
 * profiles → test_users 순으로 닉네임 보강 (관리자 API 공통)
 * @param sbAny Supabase 클라이언트 (서비스 롤/anon — 제네릭 스키마 차이 허용)
 */
import { labelFromDisplayAndUsername } from "@/lib/users/user-label";
 
export async function batchNicknamesByUserIds(sbAny: any, userIds: string[]): Promise<Record<string, string>> {
  const ids = [...new Set(userIds.filter(Boolean))];
  const out: Record<string, string> = {};
  if (!ids.length) return out;

  const { data: profiles } = await sbAny.from("profiles").select("id, display_name, nickname, username").in("id", ids);
  (profiles ?? []).forEach((p: Record<string, unknown>) => {
    const id = String(p.id ?? "");
    if (!id) return;
    const display = typeof p.display_name === "string" ? p.display_name : null;
    const legacy = typeof p.nickname === "string" ? p.nickname : null;
    const uname = typeof p.username === "string" ? p.username : null;
    const n = String(labelFromDisplayAndUsername(display ?? legacy, uname) || (display ?? legacy ?? uname ?? "")).trim();
    if (n) out[id] = n;
  });

  const needTest = ids.filter((id) => !out[id]?.trim());
  if (needTest.length) {
    const { data: tus } = await sbAny.from("test_users").select("id, display_name, username").in("id", needTest);
    (tus ?? []).forEach((t: Record<string, unknown>) => {
      const id = String(t.id ?? "");
      if (!id) return;
      const n = String((t.display_name ?? t.username ?? "") as string).trim();
      if (n) out[id] = n;
    });
  }

  ids.forEach((id) => {
    if (!out[id]?.trim()) out[id] = id.slice(0, 8) + "…";
  });

  return out;
}

export async function batchUserIdentityByUserIds(
  sbAny: any,
  userIds: string[]
): Promise<Record<string, { username?: string | null; displayName?: string | null }>> {
  const ids = [...new Set(userIds.filter(Boolean))];
  const out: Record<string, { username?: string | null; displayName?: string | null }> = {};
  if (!ids.length) return out;

  const { data: profiles } = await sbAny
    .from("profiles")
    .select("id, display_name, username")
    .in("id", ids);
  (profiles ?? []).forEach((p: Record<string, unknown>) => {
    const id = String(p.id ?? "");
    if (!id) return;
    const displayName = typeof p.display_name === "string" ? p.display_name : null;
    const username = typeof p.username === "string" ? p.username : null;
    out[id] = { displayName, username };
  });

  const needTest = ids.filter((id) => !out[id]);
  if (needTest.length) {
    const { data: tus } = await sbAny.from("test_users").select("id, display_name, username").in("id", needTest);
    (tus ?? []).forEach((t: Record<string, unknown>) => {
      const id = String(t.id ?? "");
      if (!id) return;
      const displayName = typeof t.display_name === "string" ? t.display_name : null;
      const username = typeof t.username === "string" ? t.username : null;
      out[id] = { displayName, username };
    });
  }

  return out;
}

/** 거래 후기 화면 회원 정보 — 표시 이름 · 아이디·표시명 · 탈퇴 여부 */
export type AdminReviewMemberIdentities = {
  /** 표시 이름 (탈퇴 회원은 빈 문자열 — 화면이 「탈퇴 회원」으로 쓴다, 최종 감사 E3) */
  nicknameById: Record<string, string>;
  identityById: Record<string, { username?: string | null; displayName?: string | null }>;
  withdrawn: Set<string>;
};

/**
 * 거래 후기 목록·상세 회원 정보 — profiles 1회(+ 없는 회원만 test_users 1회). 최종 감사: 예전 profiles 2회 읽기를 합침.
 * 탈퇴 = DB 단일 정의 `admin_trade_member_withdrawn` 과 같은 조건(profiles 행 없음 · status 'deleted' · deleted_at 있음).
 * test_users 에만 있는 시험 회원은 탈퇴로 보지 않는다.
 */
export async function loadAdminReviewMemberIdentities(sbAny: any, userIds: string[]): Promise<AdminReviewMemberIdentities> {
  const ids = [...new Set(userIds.filter(Boolean))];
  const nicknameById: Record<string, string> = {};
  const identityById: Record<string, { username?: string | null; displayName?: string | null }> = {};
  const withdrawn = new Set<string>();
  if (!ids.length) return { nicknameById, identityById, withdrawn };

  const { data: profiles, error: profilesErr } = await sbAny
    .from("profiles")
    .select("id, display_name, nickname, username, status, deleted_at")
    .in("id", ids);
  // 재감사: 읽기 실패를 「모두 탈퇴」로 바꾸지 않는다 — 호출한 API 가 500 으로 응답
  if (profilesErr) throw new Error("admin_review_members_read_failed");
  const seen = new Set<string>();
  (profiles ?? []).forEach((p: Record<string, unknown>) => {
    const id = String(p.id ?? "");
    if (!id) return;
    seen.add(id);
    if (p.status === "deleted" || Boolean(p.deleted_at)) {
      withdrawn.add(id);
      nicknameById[id] = "";
      identityById[id] = { displayName: null, username: null };
      return;
    }
    const display = typeof p.display_name === "string" ? p.display_name : null;
    const legacy = typeof p.nickname === "string" ? p.nickname : null;
    const uname = typeof p.username === "string" ? p.username : null;
    nicknameById[id] = String(labelFromDisplayAndUsername(display ?? legacy, uname) || (display ?? legacy ?? uname ?? "")).trim();
    identityById[id] = { displayName: display, username: uname };
  });

  const missing = ids.filter((id) => !seen.has(id));
  if (missing.length) {
    const { data: tus, error: tuErr } = await sbAny.from("test_users").select("id, display_name, username").in("id", missing);
    if (tuErr) throw new Error("admin_review_members_read_failed");
    const testSeen = new Set<string>();
    (tus ?? []).forEach((t: Record<string, unknown>) => {
      const id = String(t.id ?? "");
      if (!id) return;
      testSeen.add(id);
      const displayName = typeof t.display_name === "string" ? t.display_name : null;
      const username = typeof t.username === "string" ? t.username : null;
      nicknameById[id] = String(displayName ?? username ?? "").trim();
      identityById[id] = { displayName, username };
    });
    for (const id of missing) {
      if (testSeen.has(id)) continue;
      withdrawn.add(id);
      nicknameById[id] = "";
    }
  }
  return { nicknameById, identityById, withdrawn };
}
