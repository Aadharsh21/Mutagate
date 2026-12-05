/**
 * Where prompt files are. This module sits one level below the package root in every
 * layout: src/prompts.ts under tests, dist/prompts.js in the workspace build, and
 * dist/main.js in the single-file npm bundle, which ships prompts/ beside dist/.
 */
export const promptUrl = (name: string): URL => new URL(`../prompts/${name}.md`, import.meta.url);
