import swc from "unplugin-swc";
import { defineConfig } from "vitest/config";

// esbuild (Vitest's default) does not emit decorator metadata; SWC does (ADR-006).
export default defineConfig({
  plugins: [swc.vite({ module: { type: "es6" } })],
  test: { testTimeout: 60_000, hookTimeout: 60_000 },
});
