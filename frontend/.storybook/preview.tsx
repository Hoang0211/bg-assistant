import type { Preview } from "@storybook/nextjs-vite";
import { QueryClientProvider } from "@tanstack/react-query";
import { setupWorker } from "msw/browser";
import { mswLoader } from "msw-storybook-addon/csf3";
import { API_URL } from "@/api/client";
import "@/app/globals.css";
import { geist, geistMono } from "@/lib/fonts";
import { createTestQueryClient } from "@/lib/query-client";
import { handlers } from "@/mocks/handlers";

// The mock service worker is fetched from beside iframe.html, not from the site's root, so the
// mocks also load when the built Storybook is published in a subfolder (GitHub Pages).
async function startMockWorker() {
  const worker = setupWorker();
  await worker.start({
    quiet: true,
    serviceWorker: { url: "./mockServiceWorker.js" },
    // Only a backend request with no handler is worth a warning, not Storybook's own files.
    onUnhandledRequest(request, print) {
      if (request.url.startsWith(API_URL)) print.warning();
    },
  });
  return worker;
}

// The fonts go on <html>, as in the app's layout, so dialogs in portals get them too. Without
// them, stories fall back to the browser's serif font, whose letters sit lower beside icons.
document.documentElement.classList.add(geist.variable, geistMono.variable, "antialiased");

const preview: Preview = {
  parameters: {
    // Mock the App Router's hooks (usePathname, useRouter); a story sets its URL with nextjs.navigation.
    nextjs: { appDirectory: true },
    // The welcome page comes first, so Storybook opens on it. Then titles follow the folders: the
    // shared components, then each feature with its views before its components. Health is a
    // small part of the layout, so it goes last.
    options: {
      storySort: {
        order: [
          "Introduction",
          "Shared",
          "Games",
          ["Views", "Components"],
          "Rulebooks",
          ["Views", "Components"],
          "Chat",
          ["Views", "Components"],
          "Health",
        ],
      },
    },
    controls: {
      matchers: {
        color: /(background|color)$/i,
        date: /Date$/i,
      },
    },

    a11y: {
      // Fail story tests on accessibility violations.
      test: "error",
    },
  },
  // A fresh query client per story, made once before it renders; a story's play function can read
  // it as `loaded.queryClient`, e.g. to wait for a query to finish.
  loaders: [mswLoader(startMockWorker), () => ({ queryClient: createTestQueryClient() })],
  decorators: [
    (Story, { loaded }) => (
      <QueryClientProvider client={loaded.queryClient}>
        <Story />
      </QueryClientProvider>
    ),
  ],
  beforeEach({ msw }) {
    msw.use(...handlers);
  },
};

export default preview;
