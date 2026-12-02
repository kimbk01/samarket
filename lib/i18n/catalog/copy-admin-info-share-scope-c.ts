/**
 * 정보 공유 어드민 문구 (C) — 설계 `docs/audit/info-share-admin-ssot-audit-2026-12-01.md` §4-5(E3·E9)·§5-4 공통 줄.
 * 주제·섹션·피드·글쓰기 설정·포인트 정책·외부 글·상단 고정 화면의 409(다른 관리자 선처리)·권한 안내. ko·en 동시 (`docs/i18n-ssot.md`).
 */
export const copyAdminInfoShareScopeCMessages = {
  ko: {
    admin_info_share_c_stale_reloaded: "다른 관리자가 먼저 변경했습니다 — 최신 내용으로 다시 불러왔습니다",
    admin_info_share_c_no_perm_content: "권한 필요: 게시판 관리",
    admin_info_share_c_no_perm_point: "권한 필요: 포인트",
  },
  en: {
    admin_info_share_c_stale_reloaded: "Another admin changed this first — reloaded the latest version",
    admin_info_share_c_no_perm_content: "Permission required: Board management",
    admin_info_share_c_no_perm_point: "Permission required: Points",
  },
} as const;
