/**
 * 정보 공유 어드민 4단계 문구 (K) — 설계 `docs/audit/info-share-admin-ssot-audit-2026-12-01.md` §4-2 B5 · §4-3 C9~C12·C14·C15 · §5-4 (Owner 2026-12-02 「4단계 시작」).
 * ko·en 동시 (`docs/i18n-ssot.md`).
 */
export const copyAdminInfoShareScopeKMessages = {
  ko: {
    admin_info_share_scope_k_placeholder: "정보 공유",
    // C12 모임 종료 (위험 L2)
    admin_moim_close_group: "모임 종료",
    admin_moim_close_group_notice:
      "모임장이 종료할 때와 같아요. 모임 안 활동을 더 할 수 없고 채팅방은 읽기 전용이 돼요. 진행 중 일정은 취소되고, 멤버 전원에게 「모임 종료」 알림이 가요. 종료는 되돌릴 수 없어요",
    admin_moim_event_admin_closed: "모임 종료(관리자)",
    // C12 모임 신고 검색
    admin_moim_report_search_placeholder: "모임 이름 · 신고자(닉네임·DIBAY ID) · 신고 ID",
    // C14 운영 기록 새 대상
    admin_community_audit_target_moim: "모임",
    admin_community_audit_target_point_policy: "포인트 정책(게시판)",
    admin_community_audit_target_point_event_policy: "포인트 정책(이벤트)",
    admin_community_audit_target_point_probability_rule: "포인트 확률 규칙",
    admin_community_audit_action_moim_action: "모임 조치",
    admin_community_audit_action_moim_closed: "모임 종료",
    admin_community_audit_action_moim_deleted: "모임 삭제",
    admin_community_audit_action_moim_restored: "모임 복구",
    admin_community_audit_action_moim_info_updated: "모임 정보 수정",
    admin_community_audit_action_moim_sanction_applied: "모임 제재",
    admin_community_audit_action_moim_sanction_revoked: "모임 제재 해제",
    admin_community_audit_action_moim_report_decision: "모임 신고 처리",
    admin_community_audit_action_moim_member_changed: "모임 멤버 조치",
    admin_community_audit_action_moim_content_changed: "모임 콘텐츠 조치",
    admin_community_audit_action_moim_host_changed: "모임장 변경",
    admin_community_audit_action_moim_policies_updated: "모임 정책 변경",
    admin_community_audit_action_moim_category_changed: "모임 카테고리 변경",
    admin_community_audit_action_moim_csv_export: "모임 목록 내보내기",
    admin_community_audit_action_point_policy_changed: "포인트 정책 변경",
    admin_community_audit_action_point_policy_toggled: "포인트 정책 켜기·끄기",
    // C15 수동 지급·회수 회원 알림 결과
    admin_points_member_notified: "회원에게 알림을 보냈어요.",
    admin_points_member_notify_failed: "회원 알림은 보내지 못했어요.",
  },
  en: {
    admin_info_share_scope_k_placeholder: "FEED",
    admin_moim_close_group: "Close group",
    admin_moim_close_group_notice:
      "Same as a host closing it. No more activity in the group, and its chats become read only. Open meetups are canceled and all members get a \"Group closed\" alert. You can't undo this",
    admin_moim_event_admin_closed: "Group closed (admin)",
    admin_moim_report_search_placeholder: "Group name · reporter (nickname, DIBAY ID) · report ID",
    admin_community_audit_target_moim: "Group",
    admin_community_audit_target_point_policy: "Point policy (board)",
    admin_community_audit_target_point_event_policy: "Point policy (event)",
    admin_community_audit_target_point_probability_rule: "Point odds rule",
    admin_community_audit_action_moim_action: "Group action",
    admin_community_audit_action_moim_closed: "Group closed",
    admin_community_audit_action_moim_deleted: "Group deleted",
    admin_community_audit_action_moim_restored: "Group restored",
    admin_community_audit_action_moim_info_updated: "Group info edited",
    admin_community_audit_action_moim_sanction_applied: "Group sanction",
    admin_community_audit_action_moim_sanction_revoked: "Group sanction lifted",
    admin_community_audit_action_moim_report_decision: "Group report handled",
    admin_community_audit_action_moim_member_changed: "Group member action",
    admin_community_audit_action_moim_content_changed: "Group content action",
    admin_community_audit_action_moim_host_changed: "Host changed",
    admin_community_audit_action_moim_policies_updated: "Group policy changed",
    admin_community_audit_action_moim_category_changed: "Group category changed",
    admin_community_audit_action_moim_csv_export: "Group list exported",
    admin_community_audit_action_point_policy_changed: "Point policy changed",
    admin_community_audit_action_point_policy_toggled: "Point policy on/off",
    admin_points_member_notified: "Member was notified.",
    admin_points_member_notify_failed: "Couldn't notify the member.",
  },
} as const;
