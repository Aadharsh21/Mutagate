import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const GOOGLE_FONTS =
  '<link rel="preconnect" href="https://fonts.googleapis.com" />' +
  '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />' +
  '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist:wght@100..900&family=Geist+Mono:wght@100..900&display=swap" />';

// base "./" so the built site works from any folder or static host.
// `vite build --mode artifact` swaps the self-hosted fonts for Google Fonts.
export default defineConfig(({ mode }) => ({
  base: "./",
  plugins: [
    react(),
    {
      name: "artifact-fonts",
      transformIndexHtml: (html: string) =>
        mode === "artifact" ? html.replace("</head>", `${GOOGLE_FONTS}</head>`) : html,
    },
  ],
  build: {
    target: "es2022",
    sourcemap: false,
    rolldownOptions: { input: ["index.html", "ai-prs.html"] },
    outDir: mode === "artifact" ? "dist-artifact" : "dist",
  },
}));
