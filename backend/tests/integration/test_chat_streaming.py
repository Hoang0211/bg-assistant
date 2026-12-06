from langchain_core.messages import HumanMessage
from langgraph.checkpoint.memory import InMemorySaver
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.chat.graph import build_graph
from app.chat.nodes.router import RouteChoice
from app.chat.prompts import PLAYERS_OPTIONS, PLAYERS_QUESTION
from app.chat.state import ChatState
from app.chat.streaming import (
    CitationsEvent,
    ClarificationEvent,
    DoneEvent,
    RecommendationsEvent,
    RouteEvent,
    TokenEvent,
    ToolCallEvent,
)
from app.db.models import Game
from app.llm.fake import FakeLLMProvider
from tests.helpers import add_game, add_rulebook, chat_context, chat_events, tool_reply, wanted

REQUEST: ChatState = {"messages": [HumanMessage("Recommend a game for two.")]}
QUESTION: ChatState = {"messages": [HumanMessage("Where does the robber start in Catan?")]}
RECOMMENDATION = RouteChoice(route="recommendation")
RULES = RouteChoice(route="rules_question")


async def test_stream_events_sends_the_games_found_before_the_recommendation(
    db_session: AsyncSession, sessionmaker: async_sessionmaker[AsyncSession]
) -> None:
    db_session.add(Game(name="Azul", min_players=2, max_players=4))
    await db_session.flush()
    llm = FakeLLMProvider([RECOMMENDATION, wanted(players=2), "Try Azul."])

    events = await chat_events(
        build_graph(InMemorySaver()), REQUEST, chat_context(llm, sessionmaker)
    )

    route, found, *tokens, done = events
    assert route == RouteEvent(route="recommendation")
    assert isinstance(found, RecommendationsEvent)
    assert ([game["name"] for game in found.games], found.total, found.relaxed) == (["Azul"], 1, [])
    assert tokens == [TokenEvent(text="Try "), TokenEvent(text="Azul.")]
    assert done == DoneEvent()


async def test_stream_events_ends_with_the_player_count_question(
    sessionmaker: async_sessionmaker[AsyncSession],
) -> None:
    llm = FakeLLMProvider([RECOMMENDATION, wanted()])

    events = await chat_events(
        build_graph(InMemorySaver()), REQUEST, chat_context(llm, sessionmaker)
    )

    assert events == [
        RouteEvent(route="recommendation"),
        ClarificationEvent(question=PLAYERS_QUESTION, options=PLAYERS_OPTIONS, multiple=False),
        DoneEvent(),
    ]


async def test_stream_events_sends_each_lookup_and_the_excerpts_found_before_the_answer(
    db_session: AsyncSession, sessionmaker: async_sessionmaker[AsyncSession]
) -> None:
    catan = await add_game(db_session, "Catan")
    await add_rulebook(db_session, catan, chunks=["The robber starts in the desert."])
    search = {"game_id": catan.id, "expansion_ids": [], "query": "robber start"}
    llm = FakeLLMProvider(
        [
            RULES,
            tool_reply("find_games", query="catan"),
            tool_reply("search_rules", "call_2", **search),
            "In the desert [Catan p. 3].",
        ]
    )

    events = await chat_events(
        build_graph(InMemorySaver()), QUESTION, chat_context(llm, sessionmaker)
    )

    # find_games' result gives no event: only a search's excerpts are cited.
    route, find, lookup, found, *tokens, done = events
    assert route == RouteEvent(route="rules_question")
    assert find == ToolCallEvent(name="find_games", args={"query": "catan"})
    assert lookup == ToolCallEvent(name="search_rules", args=search)
    assert isinstance(found, CitationsEvent)
    assert [(c["game_name"], c["page_start"]) for c in found.citations] == [("Catan", 3)]
    assert "".join(token.text for token in tokens if isinstance(token, TokenEvent)) == (
        "In the desert [Catan p. 3]."
    )
    assert done == DoneEvent()


async def test_stream_events_sends_no_citations_when_a_search_finds_nothing(
    db_session: AsyncSession, sessionmaker: async_sessionmaker[AsyncSession]
) -> None:
    catan = await add_game(db_session, "Catan")
    search = {"game_id": catan.id, "expansion_ids": [], "query": "robber start"}
    llm = FakeLLMProvider(
        [RULES, tool_reply("search_rules", "call_1", **search), "Catan has no searchable rulebook."]
    )

    events = await chat_events(
        build_graph(InMemorySaver()), QUESTION, chat_context(llm, sessionmaker)
    )

    assert ToolCallEvent(name="search_rules", args=search) in events
    assert not any(isinstance(event, CitationsEvent) for event in events)
