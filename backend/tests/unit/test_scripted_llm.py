from collections.abc import Sequence

import pytest
from langchain_core.messages import (
    AIMessage,
    AnyMessage,
    BaseMessage,
    HumanMessage,
    SystemMessage,
    ToolMessage,
)
from pydantic import BaseModel

from app.chat.nodes.router import route_message
from app.chat.prompts import (
    PLAYERS_QUESTION,
    RECOMMEND_INSTRUCTIONS,
    REPLY_INSTRUCTIONS,
    RULES_INSTRUCTIONS,
    WEB_INSTRUCTIONS,
    format_conversation,
    format_genres,
    format_scope,
)
from app.chat.state import Citation
from app.chat.tools import (
    ASK_USER,
    FIND_GAMES,
    LOOKUPS,
    OFFER_WEB_SEARCH,
    GameFamily,
    GameMatch,
    RulebookState,
    format_games,
)
from app.db.models import Game
from app.llm.base import ChatReply, Part, Tool
from app.llm.scripted import (
    FAKE_PAGE,
    NOT_COVERED,
    NOT_FOUND,
    RECOMMENDATION,
    REPLY,
    WEB_ANSWER,
    WEB_PAGE,
    WHICH_GAME,
    ScriptedLLMProvider,
)
from app.retrieval.recommend import RecommendationFilter
from tests.helpers import chat_runtime

QUESTION = "How do I win at Harbor?"
# The rules agent's tools while it has lookups left, with web search on.
AGENT_TOOLS = [*LOOKUPS, ASK_USER, OFFER_WEB_SEARCH]
SCORING = Citation(
    chunk_id=1, rulebook_id=7, game_name="Harbor", section_path="Scoring", page_start=4, page_end=4
)


def _family(game_id: int, name: str) -> GameFamily:
    return GameFamily(GameMatch(game_id, name, False, RulebookState.SEARCHABLE), [])


def _found(*families: GameFamily) -> ToolMessage:
    return ToolMessage(format_games(list(families)), tool_call_id="call_1", name=FIND_GAMES.name)


def _asked(answer: str, tool: Tool = ASK_USER) -> ToolMessage:
    return ToolMessage(answer, tool_call_id="call_2", name=tool.name)


def _searched(*citations: Citation) -> ToolMessage:
    return ToolMessage(
        "[excerpts]", tool_call_id="call_3", name="search_rules", artifact=list(citations)
    )


def _scope_note(game_id: int, *expansion_ids: int) -> SystemMessage:
    game = Game(id=game_id, name="Harbor")
    expansions = [Game(id=id_, name=f"Expansion {id_}") for id_ in expansion_ids]
    return SystemMessage(format_scope(game, expansions))


async def _chat(
    messages: Sequence[BaseMessage],
    instructions: str = RULES_INSTRUCTIONS,
    tools: Sequence[Tool] = AGENT_TOOLS,
    web_search: bool = False,
) -> ChatReply:
    return await ScriptedLLMProvider().chat(
        "model", instructions, messages, tools, 100, "low", lambda _: None, web_search
    )


def _step(reply: ChatReply) -> tuple[str, list[tuple[str, dict[str, object]]]]:
    """The reply's text and each call's tool and arguments."""
    return reply.text, [(call.name, call.arguments) for call in reply.tool_calls]


async def test_complete_writes_the_fake_page() -> None:
    completion = await ScriptedLLMProvider().complete("model", "Copy the page.", [], 100, "low")

    assert completion.text == FAKE_PAGE


@pytest.mark.parametrize(
    ("messages", "route"),
    [
        ([HumanMessage("Recommend a game for 2")], "recommendation"),
        (
            [HumanMessage("Recommend a game"), AIMessage(PLAYERS_QUESTION), HumanMessage("3")],
            "recommendation",
        ),
        ([HumanMessage("hello there")], "other"),
        ([HumanMessage("Thanks!")], "other"),
        ([HumanMessage(QUESTION)], "rules_question"),
        # Only the last message counts.
        (
            [HumanMessage("Recommend a game"), AIMessage("Try Harbor."), HumanMessage(QUESTION)],
            "rules_question",
        ),
        # A number answering anything but the player count question is a rules answer.
        ([HumanMessage(QUESTION), AIMessage("How many?"), HumanMessage("3")], "rules_question"),
    ],
)
async def test_the_router_routes_by_the_last_message(
    messages: list[AnyMessage], route: str
) -> None:
    update = await route_message({"messages": messages}, chat_runtime(ScriptedLLMProvider()))

    assert update == {"route": route}


@pytest.mark.parametrize(
    ("genres", "messages", "players", "asked_genres"),
    [
        (
            ["Cooperative", "Deck building"],
            [HumanMessage("Recommend a cooperative game for 4 players")],
            4,
            ["Cooperative"],
        ),
        (["Cooperative"], [HumanMessage("Recommend a game for 1 player")], 1, []),
        (["Cooperative"], [HumanMessage("Recommend a game")], None, []),
        (
            ["Cooperative"],
            [
                HumanMessage("Recommend a cooperative game"),
                AIMessage(PLAYERS_QUESTION),
                HumanMessage("3"),
            ],
            3,
            [],
        ),
        ([], [HumanMessage("Recommend a cooperative game")], None, []),
    ],
)
async def test_the_filter_reads_the_players_and_the_librarys_genres_named(
    genres: list[str], messages: list[AnyMessage], players: int | None, asked_genres: list[str]
) -> None:
    parts: list[Part] = [format_genres(genres), format_conversation(messages, 10)]

    completion = await ScriptedLLMProvider().complete_structured(
        "model", "", parts, RecommendationFilter, 100, "low"
    )

    assert completion.value is not None
    assert (completion.value.players, completion.value.genres) == (players, asked_genres)


async def test_complete_structured_refuses_a_schema_it_has_no_reply_for() -> None:
    class Other(BaseModel):
        answer: str

    with pytest.raises(TypeError, match="no reply of type Other"):
        await ScriptedLLMProvider().complete_structured("model", "", ["text"], Other, 100, "low")


@pytest.mark.parametrize(
    ("messages", "text", "calls"),
    [
        # A question with no game set: look it up.
        ([HumanMessage(QUESTION)], "", [("find_games", {"query": QUESTION})]),
        # A question in a chat set to a game: search it, with its expansions.
        (
            [HumanMessage(QUESTION), _scope_note(3, 5, 6)],
            "",
            [("search_rules", {"game_id": 3, "expansion_ids": [5, 6], "query": QUESTION})],
        ),
        # The lookup found one game: search it.
        (
            [HumanMessage(QUESTION), AIMessage(""), _found(_family(3, "Harbor"))],
            "",
            [("search_rules", {"game_id": 3, "expansion_ids": [], "query": QUESTION})],
        ),
        # It found several: ask which.
        (
            [
                HumanMessage(QUESTION),
                AIMessage(""),
                _found(_family(3, "Harbor"), _family(4, "Harbor Junior")),
            ],
            "",
            [
                (
                    "ask_user",
                    {
                        "question": WHICH_GAME,
                        "options": ["Harbor", "Harbor Junior"],
                        "multiple": False,
                    },
                )
            ],
        ),
        # It found none.
        ([HumanMessage(QUESTION), AIMessage(""), _found()], NOT_FOUND, []),
        # The game picked is searched.
        (
            [
                HumanMessage(QUESTION),
                AIMessage(""),
                _found(_family(3, "Harbor"), _family(4, "Harbor Junior")),
                AIMessage(""),
                _asked("Harbor Junior"),
            ],
            "",
            [("search_rules", {"game_id": 4, "expansion_ids": [], "query": QUESTION})],
        ),
        # Something typed instead of a game found isn't a game.
        (
            [
                HumanMessage(QUESTION),
                AIMessage(""),
                _found(_family(3, "Harbor"), _family(4, "Harbor Junior")),
                AIMessage(""),
                _asked("Neither"),
            ],
            NOT_FOUND,
            [],
        ),
        # A search's first excerpt is cited.
        (
            [HumanMessage(QUESTION), AIMessage(""), _searched(SCORING)],
            "The rulebook covers this under Scoring [Harbor p. 4].",
            [],
        ),
        # A range of pages is cited as one.
        (
            [
                HumanMessage(QUESTION),
                AIMessage(""),
                _searched(Citation(**{**SCORING, "page_start": 4, "page_end": 5})),
            ],
            "The rulebook covers this under Scoring [Harbor pp. 4–5].",
            [],
        ),
        # A search with no excerpts covers nothing.
        ([HumanMessage(QUESTION), AIMessage(""), _searched()], NOT_COVERED, []),
        # "online" gets a web search offered after the search.
        (
            [HumanMessage("Is it allowed online?"), AIMessage(""), _searched(SCORING)],
            NOT_COVERED,
            [("offer_web_search", {"query": "Is it allowed online?"})],
        ),
        # A question typed instead of answering the offer is searched in the chat's game.
        (
            [
                HumanMessage("Is it allowed online?"),
                AIMessage(""),
                _searched(SCORING),
                AIMessage(""),
                _asked("How do I score?", OFFER_WEB_SEARCH),
                _scope_note(3),
            ],
            "",
            [("search_rules", {"game_id": 3, "expansion_ids": [], "query": "How do I score?"})],
        ),
    ],
)
async def test_the_rules_agent_steps_through_lookup_question_search_and_answer(
    messages: list[BaseMessage], text: str, calls: list[tuple[str, dict[str, object]]]
) -> None:
    assert _step(await _chat(messages)) == (text, calls)


async def test_the_rules_agent_answers_online_questions_when_it_cannot_offer_the_web() -> None:
    messages = [HumanMessage("Is it allowed online?"), AIMessage(""), _searched(SCORING)]

    reply = await _chat(messages, tools=[*LOOKUPS, ASK_USER])

    assert _step(reply) == ("The rulebook covers this under Scoring [Harbor p. 4].", [])


async def test_a_web_answer_cites_a_page() -> None:
    reply = await _chat([HumanMessage(QUESTION)], WEB_INSTRUCTIONS, [], web_search=True)

    assert (reply.text, reply.web_sources) == (WEB_ANSWER, [WEB_PAGE])


@pytest.mark.parametrize(
    ("instructions", "text"),
    [(RECOMMEND_INSTRUCTIONS, RECOMMENDATION), (REPLY_INSTRUCTIONS, REPLY)],
)
async def test_recommendations_and_replies_are_fixed_sentences(
    instructions: str, text: str
) -> None:
    reply = await _chat([HumanMessage("Hello")], instructions, [])

    assert _step(reply) == (text, [])


async def test_chat_streams_the_replys_text_a_word_at_a_time() -> None:
    pieces: list[str] = []

    reply = await ScriptedLLMProvider().chat(
        "model", REPLY_INSTRUCTIONS, [HumanMessage("Hi")], [], 100, "low", pieces.append
    )

    assert len(pieces) > 1
    assert "".join(pieces) == reply.text
