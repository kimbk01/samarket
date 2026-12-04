/**
 * 언어 재감사 2026-11-27 — misc 도메인 새 키 (설계 `docs/audit/i18n-full-reaudit-fix-design-2026-11-27.md`).
 * ko·en 을 같은 키로 동시에 넣는다. 다른 카탈로그와 키가 겹치면 `check:i18n-quality` duplicate-key 실패.
 */
export const reauditMiscMessages = {
  ko: {
    feature_page_empty_message: "기능 페이지 준비 중이에요.",
    feature_page_empty_sub: "곧 만나보실 수 있습니다.",
    service_page_empty_message: "아직 서비스 글이 없어요.",
    service_page_empty_sub: "이 카테고리의 서비스가 여기에 표시됩니다.",
    nav_new_menu: "새 메뉴",
    member_type_normal: "일반회원",
    settings_bulk_region_location_required: "대표·거래·생활 기본 주소 또는 프로필 지역을 먼저 설정해 주세요.",
    api_err_profile_not_found: "프로필을 찾을 수 없습니다.",
    api_err_sms_send_failed: "인증번호 발송에 실패했습니다.",
    api_err_member_activity_restricted: "이 회원은 현재 활동이 제한되어 있습니다.",
    api_err_profile_incomplete: "프로필 정보를 먼저 완성해 주세요.",
    admin_phone_ops_err_security_unmet: "필수 보안·공급자 설정이 충족되지 않아 켤 수 없습니다.",
    admin_phone_ops_err_rpc_unavailable: "전화 인증 설정 기능을 아직 쓸 수 없습니다. 마이그레이션 적용 후 다시 시도해 주세요.",
    admin_phone_ops_err_settings_missing: "전화 인증 설정을 찾을 수 없습니다.",
    admin_phone_ops_err_update_failed: "전화 인증 설정을 바꾸지 못했습니다.",
  },
  en: {
    feature_page_empty_message: "This page is coming soon.",
    feature_page_empty_sub: "Check back soon.",
    service_page_empty_message: "No service posts yet.",
    service_page_empty_sub: "Services in this category will show here.",
    nav_new_menu: "New menu",
    member_type_normal: "Standard member",
    settings_bulk_region_location_required: "Set your main address or profile area first.",
    api_err_profile_not_found: "Profile not found.",
    api_err_sms_send_failed: "Couldn't send the code.",
    api_err_member_activity_restricted: "This account is restricted right now.",
    api_err_profile_incomplete: "Please complete your profile first.",
    admin_phone_ops_err_security_unmet: "Required security or SMS settings are missing.",
    admin_phone_ops_err_rpc_unavailable: "Phone check settings aren't ready yet. Try again later.",
    admin_phone_ops_err_settings_missing: "Phone check settings not found.",
    admin_phone_ops_err_update_failed: "Couldn't change phone check settings.",
  },
} as const;
