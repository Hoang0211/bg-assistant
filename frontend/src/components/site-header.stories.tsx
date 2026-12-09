import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { SiteHeader } from "@/components/site-header";

const meta = {
  title: "Shared/SiteHeader",
  component: SiteHeader,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof SiteHeader>;

export default meta;
type Story = StoryObj<typeof meta>;

function at(pathname: string) {
  return { nextjs: { navigation: { pathname } } };
}

/** On a new chat, the home page. */
export const OnChat: Story = { parameters: at("/") };

export const OnGames: Story = { parameters: at("/games") };

export const OnRulebooks: Story = { parameters: at("/rulebooks") };

/** A narrow screen: the sections move to a row of their own under the name. */
export const Mobile: Story = {
  parameters: at("/games"),
  globals: { viewport: { value: "mobile1", isRotated: false } },
};
