"use client";

import { createContext, useContext, useState, type ReactNode } from "react";

const AnnounceContext = createContext<(text: string) => void>(() => undefined);

/**
 * A line screen readers read out whenever it changes, for what the chat shows without saying so,
 * such as a reply that's done. The chat pages' layout keeps it, so it outlasts the move from a new
 * chat to the chat's own page, which its first reply ends with.
 */
export function AnnounceProvider({ children }: { children: ReactNode }) {
  const [text, setText] = useState("");
  return (
    <AnnounceContext value={setText}>
      {children}
      <p role="status" className="sr-only">
        {text}
      </p>
    </AnnounceContext>
  );
}

/**
 * Sets the line `AnnounceProvider` reads out. Setting it empty first, as a new message is sent,
 * lets the same text be read again. Outside the provider, it does nothing.
 */
export function useAnnounce() {
  return useContext(AnnounceContext);
}
