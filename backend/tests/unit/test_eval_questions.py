import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from app.evaluation.library import LibraryExpansion, LibraryGame, read_library
from app.evaluation.questions import ExpectedPlace, GoldenQuestion, read_questions


def _write_question(tmp_path: Path, phrases: list[list[str]]) -> Path:
    path = tmp_path / "questions.json"
    question = {
        "id": "q-1",
        "game": "Base",
        "question": "How?",
        "expected": [{"file": "base.pdf", "pages": [3]}],
        "phrases": phrases,
        "answer": "Like this.",
        "tags": ["table"],
    }
    path.write_text(
        json.dumps({"about": "ignored", "tags": {}, "questions": [question]}), encoding="utf-8"
    )
    return path


def test_read_questions_reads_each_question(tmp_path: Path) -> None:
    path = _write_question(tmp_path, [["like this"], ["this way", "so"]])

    assert read_questions(path) == [
        GoldenQuestion(
            id="q-1",
            game="Base",
            question="How?",
            expected=[ExpectedPlace(file="base.pdf", pages=[3])],
            phrases=[["like this"], ["this way", "so"]],
            answer="Like this.",
            tags=["table"],
        )
    ]


@pytest.mark.parametrize(
    "phrases",
    [[], [[]], [["like this"], [""]], [[" "]], [["**"]], [["__"]]],
)
def test_read_questions_rejects_a_question_without_phrases_or_with_one_that_matches_all(
    tmp_path: Path, phrases: list[list[str]]
) -> None:
    path = _write_question(tmp_path, phrases)

    with pytest.raises(ValidationError):
        read_questions(path)


def test_golden_questions_match_the_library() -> None:
    questions = read_questions(Path("eval/golden_questions.json"))
    library = read_library(Path("eval/library.json"))
    expansions = [expansion for game in library.games for expansion in game.expansions]
    games: list[LibraryGame | LibraryExpansion] = [*library.games, *expansions]
    names = [game.name for game in games]
    files = {rulebook.file for game in games for rulebook in game.rulebooks}

    assert len(set(names)) == len(names)  # the eval finds each question's game by its name
    assert {question.game for question in questions} <= set(names)
    assert {place.file for question in questions for place in question.expected} <= files
