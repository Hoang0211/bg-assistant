import { CircleAlert } from "lucide-react";
import { errorMessage } from "@/api/errors";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

/**
 * What couldn't be done and why, for a failed load or a page that couldn't render, with a button
 * to try again when there's a way to: beside the title when there's room, or under the message in
 * a narrow space (a sidebar, a phone), where beside it would squeeze the message.
 */
export function ErrorAlert({
  title,
  error,
  onRetry,
}: {
  title: string;
  error: unknown;
  onRetry?: () => void;
}) {
  return (
    // The width the alert has decides where the button goes, not the window's.
    <div className="@container">
      <Alert
        variant="destructive"
        className="has-data-[slot=alert-action]:pr-2.5 @sm:has-data-[slot=alert-action]:pr-18"
      >
        <CircleAlert aria-hidden="true" />
        <AlertTitle>{title}</AlertTitle>
        <AlertDescription>{errorMessage(error)}</AlertDescription>
        {onRetry && (
          <AlertAction className="static col-start-2 mt-1.5 @sm:absolute @sm:mt-0">
            <Button variant="outline" size="sm" onClick={onRetry}>
              Try again
            </Button>
          </AlertAction>
        )}
      </Alert>
    </div>
  );
}
