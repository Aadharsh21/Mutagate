import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { CustomEase } from "gsap/CustomEase";
import { useGSAP } from "@gsap/react";

gsap.registerPlugin(ScrollTrigger, CustomEase, useGSAP);

/** Same curves as the CSS tokens, so CSS and GSAP motion feel like one system. */
CustomEase.create("out", "M0,0 C0.23,1 0.32,1 1,1");
CustomEase.create("inOut", "M0,0 C0.77,0 0.175,1 1,1");

export const MOTION_OK = "(prefers-reduced-motion: no-preference)";
export const reducedMotion = (): boolean =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export { gsap, ScrollTrigger, useGSAP };
