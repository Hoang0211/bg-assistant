from langchain_core.messages import HumanMessage, SystemMessage
from langchain_core.runnables import RunnableConfig
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.types import Command
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.chat.graph import build_graph
from app.chat.nodes.router import RouteChoice
from app.chat.prompts import PLAYERS_OPTIONS, PLAYERS_QUESTION
from app.chat.state import ChatContext, ChatState
from app.config import get_settings
from app.db.models import Game
from app.llm.fake import FakeLLMProvider
from tests.helpers import wanted

CONFIG: RunnableConfig = {"configurable": {"thread_id": "conversation-1"}}
REQUEST: ChatState = {"messages": [HumanMessage("Recommend a game.")]}


async def _add_library(db_session: AsyncSession) -> None:
    db_session.add_all(
        [
            Game(name="Azul", min_players=2, max_players=4),
            Game(name="Codenames", min_players=4, max_players=8),
        ]
    )
    await db_session.flush()


def _context(llm: FakeLLMProvider, sessionmaker: async_sessionmaker[AsyncSession]) -> ChatContext:
    return ChatContext(get_settings(), llm, sessionmaker)


async def test_graph_recommends_the_games_that_fit_and_explains_them(
    db_session: AsyncSession, sessionmaker: async_sessionmaker[AsyncSession]
) -> None:
    await _add_library(db_session)
    graph = build_graph(InMemorySaver())
    llm = FakeLLMProvider(
        [RouteChoice(route="recommendation"), wanted(players=2), "Try Azul: it seats 2."]
    )

    state = await graph.ainvoke(REQUEST, CONFIG, context=_context(llm, sessionmaker))

    assert [game["name"] for game in state["recommendations"]["games"]] == ["Azul"]
    assert state["messages"][-1].text == "Try Azul: it seats 2."
    [answer_call] = llm.chat_calls
    found = answer_call.messages[-1]
    assert isinstance(found, SystemMessage)
    assert "1. Azul (2–4 players)" in found.text


async def test_graph_asks_for_the_player_count_and_routes_the_answer_back_to_the_request(
    db_session: AsyncSession, sessionmaker: async_sessionmaker[AsyncSession]
) -> None:
    await _add_library(db_session)
    graph = build_graph(InMemorySaver())
    recommendation = RouteChoice(route="recommendation")
    llm = FakeLLMProvider(
        [
            recommendation,
            wanted(mood=["relaxing"]),
            recommendation,
            wanted(players=2, mood=["relaxing"]),
            "Try Azul.",
        ]
    )
    context = _context(llm, sessionmaker)

    stopped = await graph.ainvoke(REQUEST, CONFIG, context=context)
    [question] = stopped["__interrupt__"]
    state = await graph.ainvoke(Command(resume="2"), CONFIG, context=context)

    assert question.value == {"question": PLAYERS_QUESTION, "options": PLAYERS_OPTIONS}
    assert [message.text for message in state["messages"]] == [
        "Recommend a game.",
        PLAYERS_QUESTION,
        "2",
        "Try Azul.",
    ]
    # The router reads the answer after its question, and the request is read again with it.
    _, _, router_call, filter_call = llm.calls
    assert f"Assistant: {PLAYERS_QUESTION}\n\nUser: 2" in str(router_call.parts[0])
    assert "User: 2" in str(filter_call.parts[1])
    assert [game["name"] for game in state["recommendations"]["games"]] == ["Azul"]


async def test_graph_asks_only_once_and_then_recommends_without_a_player_count(
    db_session: AsyncSession, sessionmaker: async_sessionmaker[AsyncSession]
) -> None:
    await _add_library(db_session)
    graph = build_graph(InMemorySaver())
    recommendation = RouteChoice(route="recommendation")
    llm = FakeLLMProvider(
        [recommendation, wanted(), recommendation, wanted(), "Here are two games."]
    )
    context = _context(llm, sessionmaker)

    await graph.ainvoke(REQUEST, CONFIG, context=context)
    state = await graph.ainvoke(Command(resume="It doesn't matter"), CONFIG, context=context)

    assert "__interrupt__" not in state
    assert [game["name"] for game in state["recommendations"]["games"]] == ["Azul", "Codenames"]
    assert state["messages"][-1].text == "Here are two games."


async def test_graph_answers_a_reply_about_something_else_on_its_own_path(
    db_session: AsyncSession, sessionmaker: async_sessionmaker[AsyncSession]
) -> None:
    await _add_library(db_session)
    graph = build_graph(InMemorySaver())
    llm = FakeLLMProvider(
        [
            RouteChoice(route="recommendation"),
            wanted(),
            RouteChoice(route="other"),
            "I recommend games and answer rules questions.",
        ]
    )
    context = _context(llm, sessionmaker)

    await graph.ainvoke(REQUEST, CONFIG, context=context)
    state = await graph.ainvoke(Command(resume="What can you do?"), CONFIG, context=context)

    assert state["route"] == "other"
    assert "recommendations" not in state
    assert state["messages"][-1].text == "I recommend games and answer rules questions."
