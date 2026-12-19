/** The text with its first letter in capitals, for a message that starts a line: "Page 3". */
export function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
