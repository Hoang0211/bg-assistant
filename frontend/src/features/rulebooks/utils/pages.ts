/** A rulebook's page count as shown next to it: "1 page" or "16 pages". */
export function pageCountText(count: number) {
  return count === 1 ? "1 page" : `${count} pages`;
}

/**
 * Pages named in a sentence, with each run of three or more as a range: "page 8", "pages 3 and
 * 8", "pages 1, 3 to 5 and 8". The pages come in order, each once.
 */
export function pagesText(pages: number[]): string {
  const runs: number[][] = [];
  for (const page of pages) {
    const run = runs.at(-1);
    if (run && run.at(-1) === page - 1) {
      run.push(page);
    } else {
      runs.push([page]);
    }
  }
  const parts = runs.flatMap((run) =>
    run.length >= 3 ? [`${run[0]} to ${run.at(-1)}`] : run.map(String),
  );
  if (pages.length === 1) {
    return `page ${parts[0]}`;
  }
  return `pages ${parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`}`;
}
