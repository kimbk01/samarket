"use client";

import { useEffect, useRef } from "react";
import { HOME_V2_MOTION_AMOUNT_COUNT, type HomeV2BgMotion, type HomeV2MotionAmount } from "@/lib/home/home-v2-hero-contract";

const R = (a: number, b: number) => a + Math.random() * (b - a);
const LEAF = ["#E8A33D", "#C45A1C", "#F2C14E", "#9C3D10"];
const CONF = ["#FFC933", "#E5483B", "#2BC0D8", "#7BD389", "#F39CC7"];
const FW = ["#FFC933", "#FF6B8A", "#7BD3FF", "#B8F28A", "#FFFFFF"];

/** 조각 만들기 — 시안 v14 `fillFx` 와 같은 규칙(모양·속도·수) */
function fill(el: HTMLElement, k: HomeV2BgMotion, amount: number): void {
  el.replaceChildren();
  if (k === "none" || k === "icons") return;
  let n = amount;
  if (k === "fireworks") n = Math.max(3, Math.round(n / 5));
  if (k === "rain") n = Math.round(n * 1.6);
  n = Math.min(n, HOME_V2_FX_MAX_PARTICLES);
  el.style.setProperty("--h", `${(el.clientHeight || 380) + 30}px`);
  for (let i = 0; i < n; i++) {
    const p = document.createElement("i");
    p.className = "hv2-fxp";
    const del = -R(0, 14);
    p.style.left = `${R(0, 100)}%`;
    p.style.setProperty("--sx", `${R(-26, 26)}px`);
    if (k === "snow" || k === "bigsnow") {
      p.classList.add("flake");
      p.textContent = Math.random() < 0.6 ? "❄" : "•";
      p.style.fontSize = `${k === "bigsnow" ? R(11, 22) : R(7, 13)}px`;
      p.style.opacity = String(R(0.5, 0.95));
      p.style.animation = `hv2-fxfall ${k === "bigsnow" ? R(9, 16) : R(6, 13)}s linear ${del}s infinite`;
    } else if (k === "sparkle") {
      const z = R(3, 7);
      p.classList.add("fdot");
      p.style.width = p.style.height = `${z}px`;
      p.style.top = `${R(5, 90)}%`;
      p.style.boxShadow = "0 0 8px #fff";
      p.style.animation = `hv2-fxtw ${R(1.8, 4)}s ease-in-out ${del}s infinite`;
    } else if (k === "stars") {
      p.classList.add("star");
      p.style.top = `${R(3, 85)}%`;
      p.style.animation = `hv2-fxtw ${R(2, 5)}s ease-in-out ${del}s infinite`;
      if (i % 9 === 0) {
        const m = document.createElement("i");
        m.className = "hv2-fxp meteor";
        m.style.left = `${R(40, 100)}%`;
        m.style.top = `${R(0, 40)}%`;
        m.style.animation = `hv2-fxshoot ${R(5, 9)}s ease-out ${-R(0, 8)}s infinite`;
        el.appendChild(m);
      }
    } else if (k === "petals") {
      p.classList.add("petal");
      p.style.opacity = String(R(0.6, 1));
      p.style.animation = `hv2-fxfall ${R(8, 15)}s linear ${del}s infinite`;
    } else if (k === "leaves") {
      p.classList.add("leaf");
      p.style.background = LEAF[i % LEAF.length]!;
      p.style.animation = `hv2-fxfall ${R(7, 13)}s linear ${del}s infinite`;
    } else if (k === "rain") {
      p.classList.add("drop");
      p.style.animation = `hv2-fxrain ${R(0.6, 1.1)}s linear ${del}s infinite`;
    } else if (k === "confetti") {
      p.classList.add("conf");
      p.style.background = CONF[i % CONF.length]!;
      p.style.animation = `hv2-fxfall ${R(5, 10)}s linear ${del}s infinite`;
    } else if (k === "fireworks") {
      p.classList.add("fw");
      p.style.top = `${R(5, 55)}%`;
      p.style.left = `${R(5, 70)}%`;
      p.style.setProperty("--c", FW[i % FW.length]!);
      p.style.animation = `hv2-fxburst ${R(2.2, 3.4)}s ease-out ${del}s infinite`;
    } else if (k === "hearts") {
      p.classList.add("heart");
      p.textContent = "♥";
      p.style.fontSize = `${R(9, 16)}px`;
      p.style.top = "auto";
      p.style.bottom = "-20px";
      p.style.animation = `hv2-fxrise ${R(6, 11)}s linear ${del}s infinite`;
    } else if (k === "bubbles") {
      const z = R(6, 18);
      p.classList.add("bub");
      p.style.width = p.style.height = `${z}px`;
      p.style.top = "auto";
      p.style.bottom = "-20px";
      p.style.animation = `hv2-fxrise ${R(7, 13)}s linear ${del}s infinite`;
    }
    el.appendChild(p);
  }
}

/**
 * 배경 움직임 조각 (눈송이·함박눈·반짝이·별·꽃잎·낙엽·비·색종이·폭죽·하트·비눗방울) — 시안 v14 §4.
 * 조각은 기기에서만 만든다(무작위 → 서버 HTML 과 어긋나지 않게). 화면 밖이면 멈추고, 「동작 줄이기」면 만들지 않는다.
 * 「기능 그림 흘러내림」(icons)은 히어로의 그림 줄이 그린다.
 */
/** 넓은 화면에서도 입자 수 상한 */
const HOME_V2_FX_MAX_PARTICLES = 60;

export function HomeV2Fx({ motion, amount }: { motion: HomeV2BgMotion; amount: HomeV2MotionAmount }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const reduce = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      el.replaceChildren();
      return;
    }
    /** 휴대폰(375) 기준 입자 수 — 태블릿·PC 는 넓이 비율로 늘리고 최대 60 (설계 「배경 움직임」 양) */
    const base = HOME_V2_MOTION_AMOUNT_COUNT[amount];
    const scale = Math.max(1, (el.clientWidth || 375) / 375);
    fill(el, motion, Math.min(HOME_V2_FX_MAX_PARTICLES, Math.round(base * scale)));
    /** 화면 밖이거나 앱이 백그라운드면 멈춤 (설계 home-v2-redo 「배경 움직임」) */
    let onScreen = true;
    const sync = () => {
      if (onScreen && document.visibilityState !== "hidden") el.removeAttribute("data-paused");
      else el.setAttribute("data-paused", "1");
    };
    document.addEventListener("visibilitychange", sync);
    const io =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(([e]) => {
            if (!e) return;
            onScreen = e.isIntersecting;
            sync();
          });
    io?.observe(el);
    sync();
    return () => {
      io?.disconnect();
      document.removeEventListener("visibilitychange", sync);
    };
  }, [motion, amount]);
  return <div ref={ref} className="hv2-fxl" aria-hidden data-home-v2-fx={motion} />;
}
