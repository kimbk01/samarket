/**
 * 허브 진입 단계별 모양 비교 — 로컬 개발 서버 전용(운영 사이트 금지: 앱 실행 상한 규정)
 * (남은 위험 설계 `docs/audit/hub-entry-remaining-risks-design-2026-12-05.md` 판 2 §2-H·§7-3-13).
 *
 * 하단 탭을 누른 뒤 서버 응답(RSC)·API 응답을 일부러 늦춰 단계마다 화면을 찍고, 화면 폭의 85% 이상을 가로지르는
 * 「칸 경계 줄」(카드 위·아래 테두리, 구역 바탕 바뀜)의 y 위치를 단계끼리 비교한다. 글자·대기 막대는 폭이 좁아 세지 않는다.
 *   S1 누른 순간 뼈대 · S2 화면 자체 대기(API 지연 중) · S3 최종. 문서 열기는 D1 첫 그림 · D3 최종.
 * 판정: 최종(S3/D3) 경계 집합과 앞 단계 경계 집합이 같으면 PASS(±1px). 아니면 FAIL 과 다른 줄 목록·사진.
 *
 * 사용: BASE=http://localhost:3107 node scripts/qa/hub-entry-geometry.mjs <출력폴더> [폭,폭..] [허브,허브..]
 * 오프라인 개발 서버에서는 데이터가 없어 목록 칸 비교가 제한된다 — 결과에 그대로 남긴다(추측으로 PASS 하지 않는다).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const require = createRequire(join(process.cwd(), "package.json"));
const { chromium } = require("@playwright/test");
const { PNG } = require("pngjs");

const OUT = process.argv[2] ?? "hub-geometry-out";
const WIDTHS = (process.argv[3] ?? "375,640,820,1340").split(",").map(Number);
const BASE = process.env.BASE ?? "http://localhost:3107";
const EXEC = process.env.PW_CHROMIUM || undefined;
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) {
  console.error("로컬 개발 서버만 허용 (운영 사이트 금지)");
  process.exit(2);
}
const ALL_HUBS = {
  HOME: { path: "/home", from: "/mypage" },
  MARKET: { path: "/market", from: "/mypage" },
  PHILIFE: { path: "/philife", from: "/mypage", lounge: true },
  MOIM: { path: "/moim", from: "/mypage", lounge: true },
  DIPICK: { path: "/stores", from: "/mypage" },
  TELRING: { path: "/community-messenger", from: "/mypage" },
  MY: { path: "/mypage", from: "/stores" },
};
const HUBS = (process.argv[4] ?? Object.keys(ALL_HUBS).join(",")).split(",");
mkdirSync(OUT, { recursive: true });

const UA_PHONE = "Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const UA_TAB = "Mozilla/5.0 (Linux; Android 14; 23043RP34G) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/** 폭 85% 이상을 가로지르는 경계 줄 y 목록 (아래 하단 탭 90px 제외) — 카드 테두리는 화면 폭의 90% 이상, 대기 막대는 80% 이하 */
function boundaryRows(buf, width, height) {
  const png = PNG.sync.read(buf);
  const rows = [];
  const limit = Math.min(height, png.height) - 90;
  for (let y = 1; y < limit; y++) {
    let changed = 0;
    for (let x = 0; x < png.width; x++) {
      const a = (y * png.width + x) * 4;
      const b = ((y - 1) * png.width + x) * 4;
      const d = Math.abs(png.data[a] - png.data[b]) + Math.abs(png.data[a + 1] - png.data[b + 1]) + Math.abs(png.data[a + 2] - png.data[b + 2]);
      if (d > 18) changed++;
    }
    if (changed / png.width >= 0.85) rows.push(y);
  }
  // 붙은 줄은 하나로(첫 줄)
  return rows.filter((y, i) => i === 0 || y - rows[i - 1] > 1);
}

/** 화면에 무언가 그려졌나(빈 바탕만이 아닌가) */
async function hasInk(page) {
  return page.evaluate(() => {
    const el = document.elementFromPoint(innerWidth / 2, Math.min(200, innerHeight / 3));
    return Boolean(el && el !== document.body && el !== document.documentElement && getComputedStyle(document.body).visibility !== "hidden" && document.body.innerText.trim().length > 0);
  });
}

function diffRows(a, b) {
  const near = (y, set) => set.some((v) => Math.abs(v - y) <= 1);
  return { onlyBefore: a.filter((y) => !near(y, b)), onlyFinal: b.filter((y) => !near(y, a)) };
}

const browser = await chromium.launch(EXEC ? { executablePath: EXEC } : {});
const results = [];
for (const w of WIDTHS) {
  const h = w >= 768 ? 800 : w >= 600 ? 900 : 812;
  for (const hub of HUBS) {
    const cfg = ALL_HUBS[hub];
    if (!cfg) continue;
    for (const memory of ["cold", "warm"]) {
      const ctx = await browser.newContext({
        viewport: { width: w, height: h },
        screen: { width: w, height: h },
        deviceScaleFactor: 1,
        isMobile: w < 768,
        hasTouch: true,
        userAgent: w < 768 ? UA_PHONE : UA_TAB,
        locale: "en-US",
      });
      const page = await ctx.newPage();
      let holdRsc = false;
      let holdApi = false;
      const hold = (pred) =>
        new Promise((resolve) => {
          const tick = () => (pred() ? setTimeout(tick, 50) : resolve());
          tick();
        });
      await page.route("**/*", async (route) => {
        const req = route.request();
        const url = req.url();
        const isRsc = req.headers()["rsc"] === "1" || url.includes("_rsc=");
        if (isRsc && req.headers()["next-router-prefetch"]) return route.abort();
        if (isRsc && holdRsc) await hold(() => holdRsc);
        else if (url.includes("/api/") && holdApi) await hold(() => holdApi);
        return route.continue();
      });
      // 기억 있음(warm) = 목표 허브를 한 번 연 뒤 다른 허브로 갔다가 다시 누름(새 문서로 보관 화면 제외)
      if (memory === "warm") {
        await page.goto(BASE + cfg.path, { waitUntil: "load" });
        await page.waitForTimeout(4000);
      }
      // 문서 열기(D) — API 를 늦춘 채 첫 그림
      holdApi = true;
      await page.goto(BASE + cfg.path, { waitUntil: "commit" });
      await page.waitForLoadState("domcontentloaded");
      // 앱은 준비 전까지 화면을 가린다(시작 화면 계약) — 처음으로 무언가 그려진 화면을 D1 로 쓴다(최대 4초)
      let d1 = await page.screenshot();
      for (let i = 0; i < 40 && boundaryRows(d1, w, h).length === 0 && !(await hasInk(page)); i++) {
        await page.waitForTimeout(100);
        d1 = await page.screenshot();
      }
      holdApi = false;
      await page.waitForTimeout(5000);
      const d3 = await page.screenshot();
      // 하단 탭 누름(S)
      // 앱이 시작 경로에서 스스로 이동하면 goto 가 ERR_ABORTED — 최대 3회 다시 연다
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          await page.goto(BASE + cfg.from, { waitUntil: "load" });
          break;
        } catch {
          await page.waitForTimeout(1500);
        }
      }
      await page.waitForTimeout(3500);
      // 시작 경로에서 앱이 스스로 주소를 바꾸면(리다이렉트) 실행 문맥이 사라진다 — 한 번 더 기다려 다시 찾는다(최대 3회)
      const findTab = () => page.evaluate((t) => {
        const as = [...document.querySelectorAll("a")].filter((a) => {
          const r = a.getBoundingClientRect();
          const p = new URL(a.href).pathname;
          const ok = t === "/home" ? p === "/" || p === "/home" : t === "/philife" || t === "/moim" ? p === "/market" || p === t : p === t;
          return ok && r.width > 0 && r.top > innerHeight - 100;
        });
        const a = as[0];
        if (!a) return null;
        const r = a.getBoundingClientRect();
        return [r.left + r.width / 2, r.top + r.height / 2];
      }, cfg.path);
      let tab = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          tab = await findTab();
          break;
        } catch {
          await page.waitForLoadState("load").catch(() => {});
          await page.waitForTimeout(1500);
        }
      }
      let s1 = null, s2 = null, s3 = null, note = "";
      if (!tab) note = "탭 못 찾음";
      else if (cfg.lounge) note = "라운지 2단 메뉴는 하단 탭 기본(마켓) 뒤 상단 메뉴 전환 — 이 실행은 문서 열기만 비교";
      else {
        holdRsc = true;
        holdApi = true;
        await page.mouse.click(tab[0], tab[1]);
        await page.waitForTimeout(200);
        s1 = await page.screenshot();
        holdRsc = false;
        await page.waitForTimeout(1200);
        s2 = await page.screenshot();
        holdApi = false;
        await page.waitForTimeout(5000);
        s3 = await page.screenshot();
      }
      const tag = `${w}-${hub}-${memory}`;
      const rD1 = boundaryRows(d1, w, h), rD3 = boundaryRows(d3, w, h);
      const entry = { w, hub, memory, note, doc: diffRows(rD1, rD3) };
      writeFileSync(join(OUT, `${tag}-D1.png`), d1);
      writeFileSync(join(OUT, `${tag}-D3.png`), d3);
      if (s1 && s3) {
        const r1 = boundaryRows(s1, w, h), r2 = boundaryRows(s2, w, h), r3 = boundaryRows(s3, w, h);
        entry.tapSkeleton = diffRows(r1, r3);
        entry.pagePending = diffRows(r2, r3);
        writeFileSync(join(OUT, `${tag}-S1.png`), s1);
        writeFileSync(join(OUT, `${tag}-S2.png`), s2);
        writeFileSync(join(OUT, `${tag}-S3.png`), s3);
      }
      const bad = (d) => d && (d.onlyBefore.length || d.onlyFinal.length);
      entry.pass = !bad(entry.doc) && !bad(entry.tapSkeleton) && !bad(entry.pagePending);
      results.push(entry);
      console.log(`${entry.pass ? "PASS" : "FAIL"} ${tag} doc=${JSON.stringify(entry.doc)} tap=${JSON.stringify(entry.tapSkeleton ?? null)} pend=${JSON.stringify(entry.pagePending ?? null)} ${note}`);
      await ctx.close();
    }
  }
}
await browser.close();
writeFileSync(join(OUT, "results.json"), JSON.stringify(results, null, 1));
