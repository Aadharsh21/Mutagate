import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

// Self-hosted fonts by default. The "artifact" build loads the same faces from Google Fonts
// instead (see vite.config.ts), because that host only allows fonts from fonts.gstatic.com.
if (import.meta.env.MODE !== "artifact") {
  void import("@fontsource-variable/geist");
  void import("@fontsource-variable/geist-mono");
}
import { App } from "./App.tsx";

const el = document.getElementById("root");
if (!el) throw new Error("index.html is missing #root");
createRoot(el).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
