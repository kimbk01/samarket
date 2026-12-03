/** 어드민 감사 5단계 B 묶음 (신고·제재·회원·고객센터 — G5·G6·NS7, 2026-12-03) */
export const adminAuditS5bMessages = {
  ko: {
    admin_reports_moim_moim_reports: "모임 · moim_reports",
    admin_report_target_moim: "모임",
    admin_reports_moim_sanction: "모임 제재",
    admin_reports_ad_sanction: "광고 제재",
    admin_reports_member_filter_excludes_ledgers: "대상 회원 조건은 회원 칸이 없는 원장에 적용할 수 없어 뺐어요. 제외된 원장: {ledgers}",
    admin_member_sanctions_intro: "이 회원의 제재 기록이에요. 해제·처리는 각 줄의 처리 화면에서 해요.",
    admin_member_sanctions_th_state: "기간·해제",
    admin_member_sanctions_revoked_at: "해제됨 {time}",
    admin_member_sanctions_until: "{time}까지",
    admin_support_assignee_pick: "담당자",
  },
  en: {
    admin_reports_moim_moim_reports: "Groups · moim_reports",
    admin_report_target_moim: "Group",
    admin_reports_moim_sanction: "Group action",
    admin_reports_ad_sanction: "Ad action",
    admin_reports_member_filter_excludes_ledgers: "The member filter can't be used on records with no member. Left out: {ledgers}",
    admin_member_sanctions_intro: "This member's sanction history. Lift or handle each item on its own screen.",
    admin_member_sanctions_th_state: "Period / lifted",
    admin_member_sanctions_revoked_at: "Lifted {time}",
    admin_member_sanctions_until: "Until {time}",
    admin_support_assignee_pick: "Assignee",
  },
} as const;
