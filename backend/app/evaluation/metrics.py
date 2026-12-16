"""Retrieval metrics over one question's top results, each marked as a hit or not."""

import math
import re
from dataclasses import dataclass

from app.evaluation.questions import ExpectedPlace

_MARKDOWN_SYMBOLS = re.compile(r"[*_#|\\>]")


@dataclass(frozen=True)
class Place:
    """Where a chunk is printed: its rulebook file and page range."""

    file: str
    page_start: int
    page_end: int


def is_hit(place: Place, expected: list[ExpectedPlace]) -> bool:
    """Whether the chunk is from an expected file and covers one of that file's expected pages."""
    return any(
        entry.file == place.file
        and any(place.page_start <= page <= place.page_end for page in entry.pages)
        for entry in expected
    )


def normalize(text: str) -> str:
    """Text as phrases are matched: lower case, Markdown symbols as spaces, and each run of
    spaces as one, so a phrase copied from the rulebook matches the chunk's Markdown."""
    text = _MARKDOWN_SYMBOLS.sub(" ", text.lower())
    return " ".join(text.split())


def found_parts(content: str, phrases: list[list[str]]) -> set[int]:
    """The indexes of the answer's parts the chunk finds, by containing one of a part's phrases."""
    text = normalize(content)
    return {
        index
        for index, part in enumerate(phrases)
        if any(normalize(phrase) in text for phrase in part)
    }


def phrases_in_no_chunk(contents: list[str], phrases: list[list[str]]) -> list[str]:
    """The phrases no chunk contains, such as one a chunker change cut in two."""
    texts = [normalize(content) for content in contents]
    return [
        phrase
        for part in phrases
        for phrase in part
        if not any(normalize(phrase) in text for text in texts)
    ]


def recall(hits: list[bool]) -> float:
    """1 if any result is a hit, else 0: the question's answer was found or it wasn't."""
    return 1.0 if any(hits) else 0.0


def reciprocal_rank(hits: list[bool]) -> float:
    """1 / the first hit's rank, or 0 without a hit."""
    for rank, hit in enumerate(hits, start=1):
        if hit:
            return 1 / rank
    return 0.0


def ndcg(hits: list[bool], relevant_count: int, k: int) -> float:
    """How close the hits are to the top, against the best possible order of k results.

    relevant_count is how many chunks in the searched games are hits; the best order puts
    min(k, relevant_count) of them first.
    """
    dcg = sum(1 / math.log2(rank + 1) for rank, hit in enumerate(hits, start=1) if hit)
    ideal = sum(1 / math.log2(rank + 1) for rank in range(1, min(k, relevant_count) + 1))
    return dcg / ideal if ideal else 0.0
