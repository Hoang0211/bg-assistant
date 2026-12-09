import type { Preview } from "@storybook/nextjs-vite";
import { QueryClientProvider } from "@tanstack/react-query";
import { mswLoader } from "msw-storybook-addon/csf3";
import "@/app/globals.css";
import { geist, geistMono } from "@/lib/fonts";
import { createTestQueryClient } from "@/lib/query-client";
import { handlers } from "@/mocks/handlers";

// The fonts go on <html>, as in the app's layout, so dialogs in portals get them too. Without
// them, stories fall back to the browser's serif font, whose letters sit lower beside icons.
document.documentElement.classList.add(geist.variable, geistMono.variable, "antialiased");

const preview: Preview = {
  parameters: {
    // Mock the App Router's hooks (usePathname, useRouter); a story sets its URL with nextjs.navigation.
    nextjs: { appDirectory: true },
    // Titles follow the folders: the shared components first, then each feature with its views
    // before its components. Health is a small part of the layout, so it goes last.
    options: {
      storySort: {
        order: [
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
  loaders: [mswLoader(), () => ({ queryClient: createTestQueryClient() })],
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
