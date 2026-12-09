/** The largest PDF the backend takes: its `max_upload_mb` setting, which the API doesn't send. */
export const MAX_UPLOAD_MB = 50;

/** Why a file can't be a rulebook, before sending it; null when it can be sent. */
export function fileProblem(file: File): string | null {
  // Some systems give a PDF no type, so its name counts too.
  if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) {
    return "Not a PDF.";
  }
  if (file.size > MAX_UPLOAD_MB * 1024 * 1024) {
    return `Over ${MAX_UPLOAD_MB} MB, the largest rulebook the app takes.`;
  }
  return null;
}
