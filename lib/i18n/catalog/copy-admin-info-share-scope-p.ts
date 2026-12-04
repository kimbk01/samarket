/**
 * 정보 공유 어드민 6단계 문구 (P) — 앱 연동. 설계 `docs/audit/info-share-admin-ssot-audit-2026-12-01.md`
 * §4-6 F1~F7 · §5-3 S9 · §5-4 「주제·섹션」「피드·글쓰기 설정」 · 시안 §4-11.
 * ko·en 동시 (`docs/i18n-ssot.md`).
 */
export const copyAdminInfoShareScopePMessages = {
  ko: {
    admin_info_share_p_question_allow: "질문 허용",
    admin_info_share_p_question_allow_hint: "켜면 앱에서 이 주제로 쓴 글은 질문 글로 표시됩니다 · 관리자는 글마다 끄고 켤 수 있습니다",
    admin_info_share_p_value_on: "켜짐",
    admin_info_share_p_toggle_confirm_title: "「{name}」 {field} 바꾸기 → {value}",
    admin_info_share_p_value_off: "꺼짐",
    admin_info_share_p_saved: "저장했습니다",
    admin_info_share_p_result_synced: "{base} · 앱 반영 (임시 저장본 비움 · 다른 서버는 최대 1분 안에 반영)",
    admin_info_share_p_result_cache_failed: "{base} · 앱 임시 저장본을 비우지 못했어요 — 최대 5분 뒤 앱에 반영돼요",
    admin_info_share_p_ops_delay_note: "금칙어·글자 수 제한은 최대 1분 안에 모든 서버에 반영돼요",
    admin_info_share_p_err_section_used_by_feed:
      "앱 정보 공유 피드가 쓰는 섹션이라 주소 이름을 바꾸거나 끄거나 지울 수 없어요. 먼저 「앱 동네 피드에 쓸 섹션」을 다른 섹션으로 바꾸세요",
    admin_info_share_p_section_filter: "관심이웃 필터",
    admin_info_share_p_neighbor_filter_label: "앱에 「관심이웃만 보기」 띠 보이기",
    admin_info_share_p_neighbor_filter_hint: "끄면 앱 피드 주제 칩 아래 「관심이웃 글만 보기」 띠가 사라져요",
    admin_info_share_p_field_neighbor_filter: "관심이웃만 보기",
    admin_info_share_p_section_editor: "편집기",
    admin_info_share_p_field_editor: "새 글쓰기 편집기",
    admin_info_share_p_editor_off: "끔 — 모든 회원이 기존 편집기",
    admin_info_share_p_editor_admin: "관리자만 — 관리자가 글쓰기 화면에서 직접 켜서 확인",
    admin_info_share_p_editor_on: "모두 — 모든 회원이 새 편집기",
    admin_info_share_p_editor_override_note: "서버 비상 스위치(끔·켬)가 걸려 있으면 이 설정보다 우선해요",
    admin_info_share_p_partial_saved: "일부만 저장했습니다 ({n}/{m}) — 저장됨: {saved}",
    admin_info_share_p_part_ops: "운영 설정",
    admin_info_share_p_part_failed: "{part} 저장 안 됨 — {reason}",
  },
  en: {
    admin_info_share_p_question_allow: "Questions",
    admin_info_share_p_question_allow_hint: "When on, posts written in this topic in the app show as questions · Admins can turn it off or on per post",
    admin_info_share_p_value_on: "On",
    admin_info_share_p_toggle_confirm_title: "Change “{name}” {field} → {value}",
    admin_info_share_p_value_off: "Off",
    admin_info_share_p_saved: "Saved",
    admin_info_share_p_result_synced: "{base} · Sent to the app (cache cleared · other servers update within 1 minute)",
    admin_info_share_p_result_cache_failed: "{base} · Couldn't clear the app cache. The app updates within 5 minutes",
    admin_info_share_p_ops_delay_note: "Banned words and length limits apply everywhere within 1 minute",
    admin_info_share_p_err_section_used_by_feed:
      "The app FEED uses this section, so you can't rename its address, turn it off, or delete it. First choose another section for the app feed",
    admin_info_share_p_section_filter: "Neighbor filter",
    admin_info_share_p_neighbor_filter_label: "Show the “Neighbors only” bar in the app",
    admin_info_share_p_neighbor_filter_hint: "When off, the “Neighbors only” bar under the feed topics disappears",
    admin_info_share_p_field_neighbor_filter: "Neighbors only",
    admin_info_share_p_section_editor: "Editor",
    admin_info_share_p_field_editor: "New post editor",
    admin_info_share_p_editor_off: "Off — everyone uses the old editor",
    admin_info_share_p_editor_admin: "Admins only — admins turn it on in the write screen",
    admin_info_share_p_editor_on: "Everyone — all members use the new editor",
    admin_info_share_p_editor_override_note: "An emergency server switch (off or on) overrides this setting",
    admin_info_share_p_partial_saved: "Partly saved ({n}/{m}). Saved: {saved}",
    admin_info_share_p_part_ops: "Feed settings",
    admin_info_share_p_part_failed: "{part} not saved. {reason}",
  },
} as const;
