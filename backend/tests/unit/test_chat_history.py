from typing import Any

from langchain_core.messages import AIMessage, AnyMessage, HumanMessage, ToolMessage
from langchain_core.messages.tool import tool_call

from app.chat.history import HistoryMessage, chat_history
from app.chat.prompts import WEB_LABEL, WEB_QUESTION
from app.chat.state import Citation, RecommendationResult, WebPage

QUESTION = HumanMessage("Can the robber go on the desert?")
EXPANSIONS = "Which expansions are in play?"


def _citation(chunk_id: int) -> Citation:
    return Citation(
        chunk_id=chunk_id,
        rulebook_id=1,
        game_name="Catan",
        section_path="Robber",
        page_start=9,
        page_end=9,
    )


def _calling(name: str, call_id: str, text: str = "", **args: Any) -> AIMessage:
    """The agent's message calling one tool."""
    return AIMessage(text, tool_calls=[tool_call(name=name, args=args, id=call_id)])


def _search(call_id: str, *citations: Citation) -> list[AIMessage | ToolMessage]:
    """A search_rules call and its result, with the excerpts it found."""
    return [
        _calling("search_rules", call_id, game_id=1, expansion_ids=[], query="robber"),
        ToolMessage("excerpts", tool_call_id=call_id, name="search_rules", artifact=[*citations]),
    ]


def _user(text: str) -> HistoryMessage:
    return HistoryMessage(role="user", text=text)


def _assistant(text: str, **extra: Any) -> HistoryMessage:
    return HistoryMessage(role="assistant", text=text, **extra)


def test_chat_history_shows_what_the_user_and_assistant_said_without_the_lookups() -> None:
    messages: list[AnyMessage] = [
        QUESTION,
        _calling("find_games", "call_1", query="catan"),
        ToolMessage('[{"id": 1, "name": "Catan"}]', tool_call_id="call_1", name="find_games"),
        *_search("call_2", _citation(1)),
        AIMessage("Yes [Catan p. 9]."),
    ]

    assert chat_history(messages) == [
        _user(QUESTION.text),
        _assistant("Yes [Catan p. 9].", citations=[_citation(1)]),
    ]


def test_chat_history_gives_each_answer_the_excerpts_found_since_the_one_before() -> None:
    messages: list[AnyMessage] = [
        QUESTION,
        *_search("call_1", _citation(1)),
        *_search("call_2", _citation(2), _citation(3)),
        AIMessage("Yes [Catan p. 9]."),
        HumanMessage("Thanks!"),
        AIMessage("You're welcome."),
    ]

    assert chat_history(messages) == [
        _user(QUESTION.text),
        _assistant("Yes [Catan p. 9].", citations=[_citation(1), _citation(2), _citation(3)]),
        _user("Thanks!"),
        _assistant("You're welcome."),
    ]


def test_chat_history_shows_an_answered_question_before_its_answer() -> None:
    messages: list[AnyMessage] = [
        QUESTION,
        _calling(
            "ask_user",
            "call_1",
            question=EXPANSIONS,
            options=["Seafarers", "None"],
            multiple=True,
        ),
        ToolMessage("Seafarers", tool_call_id="call_1", name="ask_user"),
        AIMessage("Yes."),
    ]

    assert chat_history(messages) == [
        _user(QUESTION.text),
        _assistant(EXPANSIONS),
        _user("Seafarers"),
        _assistant("Yes."),
    ]


def test_chat_history_leaves_out_the_question_still_waiting() -> None:
    messages: list[AnyMessage] = [
        QUESTION,
        _calling("ask_user", "call_1", question=EXPANSIONS, options=[], multiple=True),
    ]

    assert chat_history(messages) == [_user(QUESTION.text)]


def test_chat_history_shows_the_web_offer_and_the_web_answer_with_its_pages() -> None:
    page = WebPage(title="Catan FAQ", url="https://example.com/faq")
    web_answer = WEB_LABEL + "No."
    messages: list[AnyMessage] = [
        QUESTION,
        *_search("call_1", _citation(1)),
        _calling("offer_web_search", "call_2", "Not covered.", query="catan robber desert"),
        ToolMessage("Search the web", tool_call_id="call_2", name="offer_web_search"),
        AIMessage(web_answer, response_metadata={"web_sources": [page]}),
    ]

    assert chat_history(messages) == [
        _user(QUESTION.text),
        _assistant("Not covered.", citations=[_citation(1)]),
        _assistant(WEB_QUESTION),
        _user("Search the web"),
        _assistant(web_answer, web_sources=[page]),
    ]


def test_chat_history_shows_a_recommendation_with_its_game_cards() -> None:
    found = RecommendationResult(games=[], total=0, relaxed=["max_play_time"])
    messages: list[AnyMessage] = [
        HumanMessage("A short game?"),
        AIMessage("No game fits.", response_metadata={"recommendations": found}),
    ]

    assert chat_history(messages) == [
        _user("A short game?"),
        _assistant("No game fits.", recommendations=found),
    ]
