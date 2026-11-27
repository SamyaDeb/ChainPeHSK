"use client";

import { useEffect, useRef } from "react";
import Lenis from "lenis";

/**
 * Page motion: Lenis smooth scrolling, scroll reveals ([data-reveal] + [data-d] delay in ms), count-ups ([data-count],
 * optional [data-suffix]), parallax ([data-parallax] = speed) and the top scroll-progress bar.
 * Hidden-before-reveal states live in globals.css under @media (scripting: enabled), so nothing flashes on load.
 */
export default function Motion() {
  const bar = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = document.documentElement;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

    document.querySelectorAll<HTMLElement>("[data-d]").forEach((el) => el.style.setProperty("--d", `${el.dataset.d}ms`));
    root.classList.add("motion-ready");

    const countUp = (el: HTMLElement) => {
      const target = Number(el.dataset.count);
      const suffix = el.dataset.suffix ?? "";
      if (reduced || !Number.isFinite(target)) return;
      const start = performance.now() + Number(el.dataset.d ?? 0);
      const dur = 1400;
      el.textContent = `0${suffix}`;
      const step = (now: number) => {
        const t = Math.min(1, Math.max(0, (now - start) / dur));
        el.textContent = `${Math.round(target * (1 - Math.pow(1 - t, 3)))}${suffix}`;
        if (t < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    };

    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          const el = e.target as HTMLElement;
          el.classList.add("in");
          if (el.dataset.count) countUp(el);
          io.unobserve(el);
        }
      },
      { rootMargin: "0px 0px -12% 0px", threshold: 0.12 },
    );
    document.querySelectorAll<HTMLElement>("[data-reveal], [data-count]").forEach((el) => io.observe(el));

    const parallax = [...document.querySelectorAll<HTMLElement>("[data-parallax]")];
    const applied = new WeakMap<HTMLElement, number>();
    const update = () => {
      const max = root.scrollHeight - innerHeight;
      const progress = max > 0 ? Math.min(1, scrollY / max) : 0;
      if (bar.current) bar.current.style.transform = `scaleX(${progress})`;
      // Elements in the last strip of the page never cross the observer's bottom margin: show them at the end.
      if (progress > 0.995) document.querySelectorAll<HTMLElement>("[data-reveal]:not(.in)").forEach((el) => el.classList.add("in"));
      if (reduced) return;
      const vh = innerHeight;
      for (const el of parallax) {
        const cur = applied.get(el) ?? 0; // the rect includes our own translate: remove it so the effect does not feed back
        const r = el.getBoundingClientRect();
        const top = r.top - cur;
        if (top + r.height < -200 || top > vh + 200) continue;
        const y = -(top + r.height / 2 - vh / 2) * Number(el.dataset.parallax);
        applied.set(el, y);
        el.style.translate = `0 ${y.toFixed(1)}px`;
      }
    };

    let lenis: Lenis | null = null;
    let off: (() => void) | undefined;
    if (!reduced) {
      lenis = new Lenis({ autoRaf: true, anchors: true, lerp: 0.09, smoothWheel: true });
      off = lenis.on("scroll", update);
    } else {
      addEventListener("scroll", update, { passive: true });
    }
    addEventListener("resize", update);
    update();

    return () => {
      io.disconnect();
      off?.();
      lenis?.destroy();
      removeEventListener("scroll", update);
      removeEventListener("resize", update);
    };
  }, []);

  return <div ref={bar} className="scroll-progress" aria-hidden="true" />;
}
