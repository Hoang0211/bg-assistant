/** A rulebook's page count as shown next to it: "1 page" or "16 pages". */
export function pageCountText(count: number) {
  return count === 1 ? "1 page" : `${count} pages`;
}
