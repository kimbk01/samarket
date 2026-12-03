/**
 * 구글 검색 키워드 안내 화면·공개 화면 제목 (Owner 2026-12-03 「구글 상위 노출 1·2단계 구현」).
 * 설계: docs/marketing/google-seo-plan-2026-12-03.md §2 · 화면 정의 `lib/seo/seo-landing-pages.ts`.
 * 검색어(필리핀 교민·필리핀 정보·필리핀 메신저·필리핀 중고거래)는 제목·첫 문단에 그대로 넣는다.
 */
import { APP_PRODUCT_DISPLAY_NAME as APP } from "../../brand/app-display-name";
import { DIBAY_SERVICE_BRAND as B } from "../../brand/dibay-service-brand";

export const seoLandingMessages = {
  ko: {
    seo_landing_cta_install: "앱 무료로 받기",
    seo_landing_posts_heading: "지금 올라온 글",
    seo_landing_posts_empty: "아직 올라온 글이 없어요. 앱에서 첫 글을 올려 보세요.",
    seo_landing_more_heading: "필리핀 교민 정보 더 보기",
    /** 언어 바꾸기 링크 — 바꿀 언어의 값으로 그린다(`SeoLandingPage`) */
    seo_landing_lang_name: "한국어",

    seo_community_title: `필리핀 교민 커뮤니티 · 교민방 | ${APP}`,
    seo_community_desc: "필리핀에 사는 한국인 교민 커뮤니티. 교민방 글·생활 정보·질문·중고거래·모임을 한 앱에서.",
    seo_community_h1: "필리핀 교민 커뮤니티",
    seo_community_intro: `${APP}는 필리핀에 사는 한국인을 위한 교민 커뮤니티 앱이에요. 교민방처럼 글을 나누고, 생활 정보를 묻고, 이웃과 거래해요.`,
    seo_community_point1: "필리핀 교민 라운지 — 자유게시판·일상·뉴스·맛집·골프",
    seo_community_point2: "필리핀 생활 질문과 답 — 비자·렌트·병원·환전",
    seo_community_point3: `교민 메신저 ${B.LETARING} — 무료 채팅·음성·영상 통화`,
    seo_community_web_cta: "라운지 글 보기",

    seo_info_title: `필리핀 정보 · 필리핀 생활 정보 | ${APP}`,
    seo_info_desc: "필리핀 여행정보·뉴스·일상생활·맛집·질문을 교민이 직접 올려요. 필리핀 생활 정보를 한곳에서.",
    seo_info_h1: "필리핀 생활 정보",
    seo_info_intro: "필리핀에 사는 한국인이 직접 올리는 필리핀 정보예요. 여행·뉴스·일상·맛집 소식과 생활 질문을 모아 봤어요.",
    seo_info_point1: "필리핀 여행정보와 맛집",
    seo_info_point2: "필리핀 뉴스와 일상생활 소식",
    seo_info_point3: "비자·렌트·생활 질문 — 교민이 답해요",
    seo_info_web_cta: "정보 글 더 보기",

    seo_messenger_title: `필리핀 교민 메신저 ${B.LETARING} · 무료 통화 | ${APP}`,
    seo_messenger_desc: `필리핀 교민 메신저 ${B.LETARING}. 무료 채팅·음성 통화·영상 통화·단체방을 교민 커뮤니티와 함께.`,
    seo_messenger_h1: `필리핀 교민 메신저 ${B.LETARING}`,
    seo_messenger_intro: `${B.LETARING}는 ${APP} 안에 있는 메신저예요. 필리핀에 사는 교민끼리 무료로 채팅하고 음성·영상 통화를 해요.`,
    seo_messenger_point1: "무료 채팅·사진·동영상 보내기",
    seo_messenger_point2: "무료 음성 통화·영상 통화",
    seo_messenger_point3: "단체방·친구 찾기 — 필리핀 교민과 연결",
    seo_messenger_web_cta: "앱 소개 보기",

    seo_market_title: `필리핀 중고거래 · 교민 벼룩시장 | ${APP}`,
    seo_market_desc: "필리핀 교민 중고거래 마켓. 가구·가전·차량·생활용품을 이웃 교민과 직접 사고팔아요.",
    seo_market_h1: "필리핀 교민 중고거래",
    seo_market_intro: `필리핀에 사는 교민끼리 직접 사고파는 중고거래 마켓이에요. 무료로 올리고, ${B.LETARING}로 바로 대화해요.`,
    seo_market_point1: "무료 등록 — 사진만 찍어 올리기",
    seo_market_point2: "가구·가전·차량·생활용품",
    seo_market_point3: `판매자와 ${B.LETARING} 채팅으로 바로 대화`,
    seo_market_web_cta: "중고거래 글 보기",

    seo_page_home_title: `${APP} · 필리핀 교민 커뮤니티·중고거래·메신저`,
    seo_page_lounge_title: `필리핀 교민 라운지 · 필리핀 생활 정보 | ${APP}`,
    seo_page_market_title: `필리핀 중고거래 마켓 | ${APP}`,
    seo_page_default_desc: "필리핀에 사는 한국인을 위한 교민 커뮤니티·중고거래·메신저 앱",
    seo_post_title_suffix: `필리핀 교민 라운지 ${APP}`,
  },
  en: {
    seo_landing_cta_install: "Get the free app",
    seo_landing_posts_heading: "Latest posts",
    seo_landing_posts_empty: "No posts yet. Be the first to post in the app.",
    seo_landing_more_heading: "More for Koreans in the Philippines",
    seo_landing_lang_name: "English",

    seo_community_title: `Koreans in the Philippines | ${APP}`,
    seo_community_desc: "A community app for Koreans living in the Philippines. Posts, local tips, Q&A, buy & sell and groups in one app.",
    seo_community_h1: "Korean community in the Philippines",
    seo_community_intro: `${APP} is a community app for Koreans living in the Philippines. Share posts, ask about daily life and trade with neighbors.`,
    seo_community_point1: "Community lounge — free board, daily life, news, food, golf",
    seo_community_point2: "Q&A on life in the Philippines — visa, rent, hospitals, money",
    seo_community_point3: `${B.LETARING} messenger — free chat, voice and video calls`,
    seo_community_web_cta: "See lounge posts",

    seo_info_title: `Philippines info & local tips | ${APP}`,
    seo_info_desc: "Travel tips, news, daily life, food and Q&A posted by Koreans in the Philippines.",
    seo_info_h1: "Life in the Philippines",
    seo_info_intro: "Tips about the Philippines, posted by Koreans who live here. Travel, news, daily life, food and questions in one place.",
    seo_info_point1: "Travel tips and places to eat",
    seo_info_point2: "News and daily life",
    seo_info_point3: "Visa, rent and daily life questions — answered by locals",
    seo_info_web_cta: "See more posts",

    seo_messenger_title: `${B.LETARING} messenger · Philippines | ${APP}`,
    seo_messenger_desc: `${B.LETARING} messenger: free chat, voice calls, video calls and group chats for Koreans in the Philippines.`,
    seo_messenger_h1: `${B.LETARING} messenger`,
    seo_messenger_intro: `${B.LETARING} is the messenger inside ${APP}. Chat and call other Koreans in the Philippines for free.`,
    seo_messenger_point1: "Free chat, photos and videos",
    seo_messenger_point2: "Free voice and video calls",
    seo_messenger_point3: "Group chats and finding friends nearby",
    seo_messenger_web_cta: "About the app",

    seo_market_title: `Buy & sell in the Philippines | ${APP}`,
    seo_market_desc: "Buy and sell used items with Koreans in the Philippines. Furniture, appliances, cars and more.",
    seo_market_h1: "Buy & sell in the Philippines",
    seo_market_intro: `A used goods market for Koreans in the Philippines. Post for free and chat with sellers in ${B.LETARING}.`,
    seo_market_point1: "Free to post — just add photos",
    seo_market_point2: "Furniture, appliances, cars and more",
    seo_market_point3: `Chat with sellers in ${B.LETARING}`,
    seo_market_web_cta: "See items",

    seo_page_home_title: `${APP} · Koreans in the Philippines`,
    seo_page_lounge_title: `Philippines Korean lounge | ${APP}`,
    seo_page_market_title: `Buy & sell in the Philippines | ${APP}`,
    seo_page_default_desc: "Community, buy & sell and messenger app for Koreans in the Philippines",
    seo_post_title_suffix: `Korean community in the Philippines ${APP}`,
  },
} as const;
