"""The golden questions: what the retrieval eval asks, and where each answer is printed."""

from pathlib import Path
from typing import Annotated

from pydantic import BaseModel, Field

# A few words copied from the rulebook. One without a letter or digit would match every chunk,
# since matching ignores spacing and Markdown symbols.
Phrase = Annotated[str, Field(pattern=r"[^\W_]")]


class ExpectedPlace(BaseModel):
    file: str  # a rulebook's file name in the eval library
    pages: list[int]  # PDF page numbers, from 1


class GoldenQuestion(BaseModel):
    id: str
    game: str  # the game the question is asked about; its whole family is searched
    question: str
    expected: list[ExpectedPlace]  # any of them counts
    # Each part of the answer, as the phrases that find it: any one of them counts.
    phrases: list[Annotated[list[Phrase], Field(min_length=1)]] = Field(min_length=1)
    answer: str
    tags: list[str]


class GoldenQuestions(BaseModel):
    questions: list[GoldenQuestion]


def read_questions(path: Path) -> list[GoldenQuestion]:
    return GoldenQuestions.model_validate_json(path.read_text(encoding="utf-8")).questions
