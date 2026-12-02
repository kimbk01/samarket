/**
 * 정보 공유 어드민 5단계 문구 (N) — 알림 범위판. 설계 `docs/audit/info-share-admin-ssot-audit-2026-12-01.md`
 * §4-4 D5 · §5-3 S3·S12 · §5-4 · 시안 §4-9.
 * ko·en 동시 (`docs/i18n-ssot.md`).
 */
export const copyAdminInfoShareScopeNMessages = {
  ko: {
    admin_info_share_scope_n_target_members: "정보 공유 회원 전체",
    admin_info_share_scope_n_target_active: "정보 공유 최근 30일 글·댓글 작성자",
    admin_info_share_scope_n_target_notice:
      "정보 공유에 글이나 댓글을 쓴 회원에게만 보내요. 특정 회원은 「회원 지정」, 글 작성자는 「이 글 작성자」로 보내요",
    admin_info_share_scope_n_sent_notice:
      "정보 공유에서 보낸 알림만 보여요. 이전에 보낸 알림은 공통 알림에서 확인해요",
    admin_info_share_scope_n_notify_author: "작성자에게 알림",
    admin_info_share_scope_n_target_post_author: "이 글 작성자",
    admin_info_share_scope_n_author_pick: "알림을 받을 작성자의 글을 고르세요",
    admin_info_share_scope_n_author_search_placeholder: "글 제목·내용으로 검색",
    admin_info_share_scope_n_author_search: "검색",
    admin_info_share_scope_n_author_search_failed: "글을 불러오지 못했어요. 다시 검색해 주세요",
    admin_info_share_scope_n_author_search_empty: "맞는 회원 글이 없어요",
    admin_info_share_scope_n_author_label: "작성자 {name}",
    admin_info_share_scope_n_author_change: "다른 글 고르기",
    admin_info_share_scope_n_author_missing: "알림을 받을 작성자의 글을 고르세요",
    admin_info_share_scope_n_err_author_post_not_found: "고른 글을 찾을 수 없어요",
    admin_info_share_scope_n_err_author_post_no_member: "회원이 쓴 정보 공유 글만 고를 수 있어요",
    admin_info_share_scope_n_err_author_post_lookup: "글 작성자를 확인하지 못했어요. 다시 시도해 주세요",
    admin_info_share_scope_n_err_scope_target: "정보 공유 알림에서는 고를 수 없는 받는 사람이에요",
  },
  en: {
    admin_info_share_scope_n_target_members: "All community members",
    admin_info_share_scope_n_target_active: "Community posters (last 30 days)",
    admin_info_share_scope_n_target_notice:
      "Sends only to members who posted or commented in the community. Use Selected members for specific people, or Author of a post",
    admin_info_share_scope_n_sent_notice:
      "Shows only notifications sent from the community. Older ones are in Notifications",
    admin_info_share_scope_n_notify_author: "Notify author",
    admin_info_share_scope_n_target_post_author: "Author of a post",
    admin_info_share_scope_n_author_pick: "Pick the post whose author gets this",
    admin_info_share_scope_n_author_search_placeholder: "Search post title or text",
    admin_info_share_scope_n_author_search: "Search",
    admin_info_share_scope_n_author_search_failed: "Couldn't load posts. Try again",
    admin_info_share_scope_n_author_search_empty: "No member posts found",
    admin_info_share_scope_n_author_label: "Author {name}",
    admin_info_share_scope_n_author_change: "Pick another post",
    admin_info_share_scope_n_author_missing: "Pick the post whose author gets this",
    admin_info_share_scope_n_err_author_post_not_found: "Couldn't find that post",
    admin_info_share_scope_n_err_author_post_no_member: "Pick a community post written by a member",
    admin_info_share_scope_n_err_author_post_lookup: "Couldn't check the post author. Try again",
    admin_info_share_scope_n_err_scope_target: "This audience can't be used for community notifications",
  },
} as const;
