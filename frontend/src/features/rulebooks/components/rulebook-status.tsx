import { Loader2 } from "lucide-react";
import type { RulebookRead } from "@/api/types";
import { Badge } from "@/components/ui/badge";

/** Where a rulebook is in its ingest, as a badge. */
export function RulebookStatus({ status }: { status: RulebookRead["status"] }) {
  switch (status) {
    case "uploaded":
      return <Badge variant="outline">Waiting</Badge>;
    case "processing":
      return (
        <Badge variant="secondary">
          <Loader2 aria-hidden="true" className="animate-spin" />
          Parsing
        </Badge>
      );
    case "ready":
      return <Badge>Ready</Badge>;
    case "incomplete":
      return <Badge variant="destructive">Incomplete</Badge>;
    case "failed":
      return <Badge variant="destructive">Failed</Badge>;
  }
}
