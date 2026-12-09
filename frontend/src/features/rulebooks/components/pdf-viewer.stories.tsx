import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { http, HttpResponse } from "msw";
import { useState, type ComponentProps } from "react";
import { expect, waitFor } from "storybook/test";
import { API_URL } from "@/api/client";
import { PdfViewer } from "@/features/rulebooks/components/pdf-viewer";
import { PDF_OPEN_TIMEOUT_MS } from "@/mocks/pdf";
import { url } from "@/mocks/responses";

/** The viewer keeping its own page, as the rulebook's page keeps it in the URL. */
function Stateful({ page, ...props }: ComponentProps<typeof PdfViewer>) {
  const [shown, setShown] = useState(page);
  return <PdfViewer {...props} page={shown} onPageChange={setShown} />;
}

const meta = {
  title: "Rulebooks/Components/PdfViewer",
  component: PdfViewer,
  render: (args) => <Stateful {...args} />,
  // Catan's rulebook: the mock's generated PDF, 16 pages, each saying its number.
  args: { url: `${API_URL}/api/rulebooks/1/file`, page: 1, onPageChange: () => {} },
} satisfies Meta<typeof PdfViewer>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The first page, with Previous off. */
export const FirstPage: Story = {
  async play({ canvas }) {
    await expect(
      await canvas.findByText("Page 1 of 16", {}, { timeout: PDF_OPEN_TIMEOUT_MS }),
    ).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Previous" })).toBeDisabled();
  },
};

/** Opened at a page, as a citation opens it; Next turns to the one after. */
export const AtPage: Story = {
  args: { page: 8 },
  async play({ canvas, userEvent }) {
    await canvas.findByText("Page 8 of 16", {}, { timeout: PDF_OPEN_TIMEOUT_MS });
    await userEvent.click(canvas.getByRole("button", { name: "Next" }));
    await expect(canvas.getByText("Page 9 of 16")).toBeVisible();
  },
};

/** A page past the last shows the last, with Next off. */
export const PastTheEnd: Story = {
  args: { page: 99 },
  async play({ canvas }) {
    await expect(
      await canvas.findByText("Page 16 of 16", {}, { timeout: PDF_OPEN_TIMEOUT_MS }),
    ).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Next" })).toBeDisabled();
  },
};

/** The file can't be fetched: the reason, in place of the page. */
export const Unreachable: Story = {
  beforeEach({ msw }) {
    msw.use(http.get(url("/rulebooks/:rulebookId/file"), () => HttpResponse.error()));
  },
  async play({ canvas }) {
    await waitFor(() => expect(canvas.getByText("Couldn't open the PDF")).toBeVisible(), {
      timeout: PDF_OPEN_TIMEOUT_MS,
    });
  },
};
