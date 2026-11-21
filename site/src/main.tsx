import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { App } from "./App.tsx";

const el = document.getElementById("root");
if (!el) throw new Error("index.html is missing #root");
createRoot(el).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
