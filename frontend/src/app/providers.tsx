"use client";

import { QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { createQueryClient } from "@/lib/query-client";

/** Client-side providers shared by every page; currently the TanStack Query client. */
export function Providers({ children }: { children: ReactNode }) {
  // One QueryClient per browser session; useState keeps the same one across re-renders.
  const [queryClient] = useState(createQueryClient);
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
