import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/index.ts"],
  format: "esm",
  dts: true,
  sourcemap: false,
  fixedExtension: false, // index.js and index.d.ts, matching `exports`
});
