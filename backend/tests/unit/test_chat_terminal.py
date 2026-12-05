import pytest

from app.chat.state import Citation, GameCard
from app.chat.streaming import (
    ChatEvent,
    CitationsEvent,
    ClarificationEvent,
    DoneEvent,
    ErrorEvent,
    RecommendationsEvent,
    RouteEvent,
    TokenEvent,
    ToolCallEvent,
    WebSourcesEvent,
)
from app.chat.terminal import answer_text, event_line, format_question

EXPANSIONS = ClarificationEvent(
    question="Which expansions are in play?",
    options=["Seafarers", "Cities & Knights", "None"],
    multiple=True,
)
WEB = ClarificationEvent(
    question="Search the web for this?", options=["Search the web", "No thanks"], multiple=False
)


def _game(name: str) -> GameCard:
    return GameCard(
        id=1,
        name=name,
        is_expansion=False,
        min_players=None,
        max_players=None,
        min_play_time_minutes=None,
        max_play_time_minutes=None,
        min_age=None,
        genres=[],
        description=None,
    )


def _citation(page_start: int, page_end: int) -> Citation:
    return Citation(
        chunk_id=1,
        rulebook_id=1,
        game_name="Catan",
        section_path="Setup",
        page_start=page_start,
        page_end=page_end,
    )


def test_format_question_letters_its_options() -> None:
    assert format_question(WEB) == (
        "Search the web for this?\n"
        "  a) Search the web\n"
        "  b) No thanks\n"
        "  (pick a letter, or type your own answer)"
    )


def test_format_question_says_several_options_may_be_picked() -> None:
    assert format_question(EXPANSIONS).endswith(
        "  (pick one or more letters, like a, c, or type your own answer)"
    )


def test_format_question_without_options_is_only_the_question() -> None:
    question = ClarificationEvent(question="Which game?", options=[], multiple=False)

    assert format_question(question) == "Which game?"


@pytest.mark.parametrize(
    ("typed", "question", "answer"),
    [
        ("a", WEB, "Search the web"),
        (" B ", WEB, "No thanks"),
        ("a, b", EXPANSIONS, "Seafarers, Cities & Knights"),
        ("a b", EXPANSIONS, "Seafarers, Cities & Knights"),
    ],
)
def test_answer_text_sends_the_options_the_letters_pick(
    typed: str, question: ClarificationEvent, answer: str
) -> None:
    assert answer_text(typed, question) == answer


@pytest.mark.parametrize(
    ("typed", "question"),
    [
        ("a, b", WEB),  # only one may be picked
        ("c", WEB),  # no option c
        ("a and b", EXPANSIONS),
        ("ab", EXPANSIONS),
    ],
)
def test_answer_text_sends_anything_else_as_typed(typed: str, question: ClarificationEvent) -> None:
    assert answer_text(f" {typed} ", question) == typed


@pytest.mark.parametrize(
    ("event", "line"),
    [
        (RouteEvent(route="rules_question"), "[rules question]"),
        (
            ToolCallEvent(name="search_rules", args={"game_id": 3, "query": "robber"}),
            "[search_rules: game_id=3, query=robber]",
        ),
        (
            CitationsEvent(citations=[_citation(3, 3), _citation(4, 5)]),
            "[found: Catan p. 3 (Setup); Catan pp. 4-5 (Setup)]",
        ),
        (
            RecommendationsEvent(games=[_game("Azul"), _game("Catan")], total=7, relaxed=[]),
            "[7 games fit: Azul, Catan]",
        ),
        (
            RecommendationsEvent(games=[_game("Azul")], total=1, relaxed=["max_play_time"]),
            "[1 game fits: Azul; dropped: max_play_time]",
        ),
        (
            WebSourcesEvent(pages=[{"title": "FAQ", "url": "https://example.com/faq"}]),
            "[sources:\n  FAQ: https://example.com/faq]",
        ),
        (ErrorEvent(message="Try again."), "[error: Try again.]"),
        (TokenEvent(text="Hi"), None),
        (EXPANSIONS, None),
        (DoneEvent(), None),
    ],
)
def test_event_line_shows_what_the_event_says(event: ChatEvent, line: str | None) -> None:
    assert event_line(event) == line
