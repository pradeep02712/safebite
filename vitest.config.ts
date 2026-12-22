import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globalSetup: "./test/global-setup.ts",
    // On Windows, Node can abort while a process with recently closed sockets exits.
    // Threads share one process, so test files do not go through that path.
    pool: "threads",
  },
});
