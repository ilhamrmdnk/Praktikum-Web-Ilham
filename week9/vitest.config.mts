import { defineConfig } from "vitest/config";
import { loadEnv } from "vite";
import tsconfigPaths from "vite-tsconfig-paths";

export default defineConfig(({ mode }) => ({
  plugins: [tsconfigPaths()],
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    exclude: [
      "tests/web-crud.test.ts",
      "tests/access-control.test.ts",
      "tests/public-key-release.test.ts",
      "tests/*.vitest.test.ts",
    ],
    env: loadEnv(mode, process.cwd(), ""),
    fileParallelism: false,
    unstubGlobals: true,
  },
}));
