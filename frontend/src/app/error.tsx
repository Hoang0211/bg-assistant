"use client";

import { ErrorAlert } from "@/components/error-alert";

/**
 * A page that failed to render, shown in place of the page under the header. A failed fetch shows
 * inside its own container instead, so this is for errors in the page's code.
 */
export default function PageError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorAlert title="This page couldn't be shown" error={error} onRetry={retry} />;
}
