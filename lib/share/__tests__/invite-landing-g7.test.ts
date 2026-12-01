import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isGuestPublicBrowsePath } from "@/lib/auth/guest-browse-access-policy";
import { shareInviteMessages } from "@/lib/i18n/catalog/share-invite";
import { inviteMembersKey } from "@/lib/share/invite-members-key";

const read = (rel: string) => readFileSync(path.join(process.cwd(), rel), "utf8");

describe("초대 랜딩 비회원 공개 (Owner G-7 2026-11-14)", () => {
  it("초대 랜딩 공개 — 모임은 목록·소개만 추가 공개(비회원 둘러보기 계약 2026-12-01), 그 밖 /moim·/group 하위는 회원 전용", () => {
    expect(isGuestPublicBrowsePath("/moim/i/" + "a".repeat(64))).toBe(true);
    expect(isGuestPublicBrowsePath("/group/AbC-_123")).toBe(true);
    expect(isGuestPublicBrowsePath("/moim")).toBe(true);
    expect(isGuestPublicBrowsePath("/moim/1234")).toBe(false);
    expect(isGuestPublicBrowsePath("/moim/0b0b0b0b-1111-2222-3333-444444444444/posts")).toBe(false);
    expect(isGuestPublicBrowsePath("/moim/i/x/y")).toBe(false);
    expect(isGuestPublicBrowsePath("/group/x/members")).toBe(false);
    expect(isGuestPublicBrowsePath("/group-chat/room-1")).toBe(false);
  });

  it("비회원 미리보기 = 이름·사진·인원·승인 여부만 (소개·멤버·대화 없음)", () => {
    const src = read("lib/share/invite-landing-preview.server.ts");
    expect(src).toContain('.select("name, cover_image_url, member_count, join_mode, status, platform_state")');
    expect(src).not.toMatch(/\bintro\b|host_user_id|created_by/);
    expect(src).not.toContain("r.preview.summary");
    const card = read("components/share/InviteLandingGuestCard.tsx");
    expect(card).toContain("share_invite_login_cta");
    expect(card).not.toMatch(/summary|intro/);
  });

  it("가입은 로그인 후 기존 화면으로 — 비회원 화면에 가입 API 호출 없음 · 로그인 후 이 주소로 복귀", () => {
    for (const rel of ["app/(main)/moim/i/[token]/page.tsx", "app/(main)/group/[token]/page.tsx"]) {
      const src = read(rel);
      expect(src, rel).toContain("getOptionalAuthenticatedUserId");
      // 로그인 단일화(2026-12-01): 카드 버튼 = 앱 안 로그인 창, 로그인 뒤 이 초대 주소(loginNext)
      expect(src, rel).toContain("loginNext=");
      expect(src, rel).not.toMatch(/\/api\/[^"']*join/);
    }
    expect(read("components/share/InviteLandingGuestCard.tsx")).not.toContain("/api/");
    expect(read("components/share/InviteLandingGuestCard.tsx")).toContain("requireLoginAndReload(");
  });

  it("초대 링크 미리보기는 검색 제외", () => {
    const src = read("lib/share/invite-landing-metadata.server.ts");
    expect(src).toContain("index: false");
  });
});

describe("초대 인원 문구 단수·복수 (2026-11-14 실기: 멤버 1명 미리보기가 「1 members」)", () => {
  it("1명 = 단수 키, 그 밖 = 복수 키", () => {
    expect(inviteMembersKey(1)).toBe("share_invite_members_one");
    expect(inviteMembersKey(0)).toBe("share_invite_members");
    expect(inviteMembersKey(2)).toBe("share_invite_members");
    expect(shareInviteMessages.en.share_invite_members_one).toBe("1 member");
    expect(shareInviteMessages.ko.share_invite_members_one).toBe("멤버 1명");
  });

  it("링크 미리보기와 비회원 화면이 같은 키 선택을 쓴다", () => {
    expect(read("lib/share/invite-landing-metadata.server.ts")).toContain("inviteMembersKey(preview.memberCount)");
    expect(read("components/share/InviteLandingGuestCard.tsx")).toContain("inviteMembersKey(preview.memberCount)");
  });
});
