import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../styles.css";
import "./report.css";
import { Report } from "./Report.tsx";

if (import.meta.env.MODE !== "artifact") {
  void import("@fontsource-variable/geist");
  void import("@fontsource-variable/geist-mono");
}

const el = document.getElementById("root");
if (!el) throw new Error("ai-prs.html is missing #root");
createRoot(el).render(
  <StrictMode>
    <Report />
  </StrictMode>,
);
