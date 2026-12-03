import { useEffect } from "react";
import data from "./data/study.json";
import type { Study as StudyData } from "../scripts/study-data.ts";
import { Hero } from "./sections/Hero.tsx";
import { Story } from "./sections/Story.tsx";
import { Study } from "./sections/Study.tsx";
import { Explorer } from "./sections/Explorer.tsx";
import { Footer, Limits, Nav } from "./sections/Chrome.tsx";
import { startSmoothScroll } from "./lib/smooth.ts";

const study = data as unknown as StudyData & { builtAt: string };

export function App() {
  useEffect(() => startSmoothScroll(), []);
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <span id="top" />
      <Nav />
      <main id="main">
        <Hero />
        <Story />
        <Study data={study} />
        <Explorer survivors={study.survivors} />
        <Limits />
      </main>
      <Footer builtAt={study.builtAt} />
    </>
  );
}
