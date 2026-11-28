import { playwright } from "@vitest/browser-playwright";
import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config.ts";

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      projects: [
        {
          extends: true,
          test: {
            name: "unit",
            environment: "node",
            include: ["src/**/*.test.ts"],
            exclude: ["src/**/*.browser.test.*"],
          },
        },
        {
          extends: true,
          // Pre-bundle browser test dependencies so Vite doesn't reload mid-run
          // on a cold cache when discovering CJS/ESM deps dynamically.
          optimizeDeps: {
            include: [
              "@tanstack/react-query",
              "axios",
              "class-variance-authority",
              "clsx",
              "lucide-react",
              "radix-ui",
              "react-router",
              "tailwind-merge",
              "vitest-browser-react",
              "zod",
            ],
          },
          test: {
            name: "browser",
            include: ["src/**/*.browser.test.tsx"],
            browser: {
              enabled: true,
              headless: true,
              provider: playwright(),
              instances: [{ browser: "chromium" }],
            },
          },
        },
      ],
    },
  }),
);
