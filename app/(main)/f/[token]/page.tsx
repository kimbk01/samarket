import { FriendQrWebLanding } from "@/components/community-messenger/friend-qr/FriendQrWebLanding";
import { resolveFriendQrOwner } from "@/lib/community-messenger/friend-qr/friend-qr.server";
import {
  buildFriendQrAndroidIntentUrl,
  buildFriendQrDeepLink,
  buildFriendQrHomePath,
  isFriendQrToken,
} from "@/lib/community-messenger/friend-qr/friend-qr-contract";

export const dynamic = "force-dynamic";

/**
 * 휴대폰 카메라로 친구 QR 을 찍었을 때 열리는 웹 페이지 (설계안 v3 §3.6 · 시안 I).
 * 사진·이름만 보여 주고 [앱에서 열기](dibay://friend/…) · [웹에서 계속](메신저 결과 시트 — 비회원은 telRING 소개 패널에서 로그인).
 * 앱 링크(https 로 바로 앱 열기)는 4단계 네이티브. Android 「앱에서 열기」는 intent 주소(앱이 없으면 Play 스토어).
 */
export default async function FriendQrWebPage({ params }: { params: Promise<{ token: string }> }) {
  const { token: raw } = await params;
  const token = String(raw ?? "").trim();
  const res = isFriendQrToken(token) ? await resolveFriendQrOwner(token) : null;
  const homePath = isFriendQrToken(token) ? buildFriendQrHomePath(token) : "/community-messenger";
  return (
    <FriendQrWebLanding
      owner={res && res.ok ? { displayName: res.owner.displayName, avatarUrl: res.owner.avatarUrl } : null}
      appLink={isFriendQrToken(token) ? buildFriendQrDeepLink(token) : null}
      androidAppLink={isFriendQrToken(token) ? buildFriendQrAndroidIntentUrl(token) : null}
      /* 비회원도 메신저 화면으로 — 소개 패널 「로그인하고 시작하기」 → 로그인 뒤 같은 주소(결과 시트). 로그인 화면 강제 금지 (2026-12-01) */
      continueHref={homePath}
    />
  );
}
