import { defineConfig, devices } from "@playwright/test";

// Runs against the end-to-end tests' own stack, which `just e2e` starts in containers. It starts
// no servers itself: the dev servers would have it write to the dev database.
export default defineConfig({
  testDir: "./e2e",
  reporter: "list",
  // A test that uploads a rulebook waits for it to be read, which loads the embedding model.
  timeout: 120_000,
  use: { baseURL: "http://localhost:3000", trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
