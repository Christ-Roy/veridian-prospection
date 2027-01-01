import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  // tsconfig garde jsx « preserve » pour Next : les tests de composants (.tsx) transforment le JSX eux-mêmes.
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    // e2e/integration: integration tests against a real Postgres (slow)
    // src/**/*.test.ts: unit tests colocated with source files (fast, mocked)
    // __tests__/api: route handler tests with mocked deps (fast)
    include: [
      "e2e/integration/**/*.test.ts",
      "src/**/*.test.{ts,tsx}",
      "__tests__/**/*.test.{ts,tsx}",
    ],
    testTimeout: 30000,
    environment: "node",
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
      // Le plus précis d'abord : l'alias du dessous remplacerait le début du chemin.
      "@veridian/shared/texte": path.resolve(__dirname, "./shared/shared/texte"),
      "@veridian/shared": path.resolve(__dirname, "./shared/shared/index.ts"),
    },
  },
});
