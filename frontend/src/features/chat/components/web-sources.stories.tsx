import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect } from "storybook/test";
import { WebSources } from "@/features/chat/components/web-sources";

const meta = {
  title: "Chat/Components/WebSources",
  component: WebSources,
  args: {
    pages: [
      { title: "Catan FAQ", url: "https://example.com/catan-faq" },
      { title: "Catan errata, 6th edition", url: "https://example.com/catan-errata" },
    ],
  },
} satisfies Meta<typeof WebSources>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The pages a web answer cites. */
export const Sources: Story = {
  async play({ canvas }) {
    await expect(canvas.getByRole("link", { name: "Catan FAQ" })).toBeVisible();
  },
};
