import Lenis from "lenis";
import { gsap, ScrollTrigger, reducedMotion } from "./motion.ts";

let lenis: Lenis | null = null;

/** Lenis on desktop pointers only, synced to GSAP's ticker; native scroll everywhere else. */
export function startSmoothScroll(): () => void {
  if (reducedMotion() || !window.matchMedia("(hover: hover) and (pointer: fine)").matches)
    return () => undefined;
  lenis = new Lenis({ lerp: 0.1, smoothWheel: true });
  lenis.on("scroll", () => {
    ScrollTrigger.update();
  });
  const tick = (time: number): void => lenis?.raf(time * 1000);
  gsap.ticker.add(tick);
  gsap.ticker.lagSmoothing(0);
  return () => {
    gsap.ticker.remove(tick);
    lenis?.destroy();
    lenis = null;
  };
}

/** In-page links go through Lenis when it runs, so anchors land under the sticky nav. */
export function scrollToHash(hash: string): void {
  const el = document.querySelector(hash);
  if (!(el instanceof HTMLElement)) return;
  if (lenis) lenis.scrollTo(el, { offset: -64, duration: 0.9 });
  else el.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
}

export function scrollToY(y: number): void {
  if (lenis) lenis.scrollTo(y, { duration: 0.9 });
  else window.scrollTo({ top: y, behavior: reducedMotion() ? "auto" : "smooth" });
}
