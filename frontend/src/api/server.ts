import "server-only";
import { createApiClient } from "@/api/client";

// Read when the server runs, not inlined at build time like NEXT_PUBLIC_ variables. In compose it is
// http://backend:8000, because there localhost is the frontend's own container.
export const SERVER_API_URL = process.env.API_URL || "http://localhost:8000";

/** The client for Server Components and other code that runs on the Next.js server. */
export const serverApi = createApiClient(SERVER_API_URL);
