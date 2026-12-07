import type { Preview } from "@storybook/nextjs-vite";
import { QueryClientProvider } from "@tanstack/react-query";
import { mswLoader } from "msw-storybook-addon/csf3";
import "@/app/globals.css";
import { createTestQueryClient } from "@/lib/query-client";
import { handlers } from "@/mocks/handlers";

const preview: Preview = {
  parameters: {
    // Mock the App Router's hooks (usePathname, useRouter); a story sets its URL with nextjs.navigation.
    nextjs: { appDirectory: true },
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
  loaders: [mswLoader()],
  decorators: [
    (Story) => (
      <QueryClientProvider client={createTestQueryClient()}>
        <Story />
      </QueryClientProvider>
    ),
  ],
  beforeEach({ msw }) {
    msw.use(...handlers);
  },
};

export default preview;
