import { translate } from "@/lib/i18n/messages";
import { PARTIAL_LOAD_NOTICE_ID } from "@/lib/startup/server-content-guard";

/**
 * 서버 본문이 있는 웹 문서의 조각 실패·멈춤 안내 — 본문을 가리지 않는 위쪽 작은 띠(문서당 1개).
 * 인라인 시작 가드(`pre-hydration-guard-script.ts`)의 띠와 같은 id·모양 — 이미 있으면 다시 만들지 않는다.
 */
export function showPartialLoadNotice(): void {
  if (typeof document === "undefined") return;
  try {
    if (document.getElementById(PARTIAL_LOAD_NOTICE_ID)) return;
    const lang = document.documentElement.lang === "ko" ? "ko" : "en";
    const bar = document.createElement("div");
    bar.id = PARTIAL_LOAD_NOTICE_ID;
    bar.setAttribute("role", "status");
    bar.style.cssText =
      "position:fixed;top:0;left:0;right:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;gap:12px;min-height:40px;max-height:48px;padding:6px 12px;background:#FFF7E6;color:#362415;font:13px/1.3 system-ui,-apple-system,sans-serif;box-shadow:0 1px 2px rgba(0,0,0,.08)";
    const text = document.createElement("span");
    text.textContent = translate(lang, "seo_partial_load_notice");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = translate(lang, "seo_partial_load_reload");
    btn.style.cssText = "border:none;border-radius:4px;background:#0B421A;color:#FFFCFC;padding:4px 12px;font-size:13px;cursor:pointer";
    btn.onclick = () => window.location.reload();
    bar.appendChild(text);
    bar.appendChild(btn);
    document.body.appendChild(bar);
  } catch {
    /* 안내 실패는 무시 — 본문은 그대로 */
  }
}
