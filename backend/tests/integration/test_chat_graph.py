from langchain_core.messages import HumanMessage, SystemMessage, ToolMessage
from langchain_core.runnables import RunnableConfig
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.types import Command
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.chat.graph import build_graph
from app.chat.nodes.router import RouteChoice
from app.chat.prompts import PLAYERS_OPTIONS, PLAYERS_QUESTION, format_scope
from app.chat.state import ChatState
from app.config import get_settings
from app.db.models import Game
from app.llm.fake import FakeLLMProvider
from tests.helpers import add_game, add_rulebook, chat_context, tool_reply, wanted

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


async def test_graph_recommends_the_games_that_fit_and_explains_them(
    db_session: AsyncSession, sessionmaker: async_sessionmaker[AsyncSession]
) -> None:
    await _add_library(db_session)
    graph = build_graph(InMemorySaver())
    llm = FakeLLMProvider(
        [RouteChoice(route="recommendation"), wanted(players=2), "Try Azul: it seats 2."]
    )

    state = await graph.ainvoke(REQUEST, CONFIG, context=chat_context(llm, sessionmaker))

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
    context = chat_context(llm, sessionmaker)

    stopped = await graph.ainvoke(REQUEST, CONFIG, context=context)
    [question] = stopped["__interrupt__"]
    state = await graph.ainvoke(Command(resume="2"), CONFIG, context=context)

    assert question.value == {
        "question": PLAYERS_QUESTION,
        "options": PLAYERS_OPTIONS,
        "multiple": False,
    }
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
    context = chat_context(llm, sessionmaker)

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
    context = chat_context(llm, sessionmaker)

    await graph.ainvoke(REQUEST, CONFIG, context=context)
    state = await graph.ainvoke(Command(resume="What can you do?"), CONFIG, context=context)

    assert state["route"] == "other"
    assert "recommendations" not in state
    assert state["messages"][-1].text == "I recommend games and answer rules questions."


QUESTION: ChatState = {"messages": [HumanMessage("Can ships move past the robber in Catan?")]}
RULES = RouteChoice(route="rules_question")


async def _add_catan(db_session: AsyncSession) -> tuple[Game, Game]:
    catan = await add_game(db_session, "Catan")
    seafarers = await add_game(db_session, "Seafarers", base=catan)
    await add_rulebook(db_session, catan, chunks=["The robber blocks a hex."])
    await add_rulebook(db_session, seafarers, chunks=["Ships can't pass the pirate."])
    return catan, seafarers


async def test_graph_answers_a_rules_question_from_the_rulebooks_and_saves_the_scope(
    db_session: AsyncSession, sessionmaker: async_sessionmaker[AsyncSession]
) -> None:
    catan, seafarers = await _add_catan(db_session)
    graph = build_graph(InMemorySaver())
    search = {"game_id": catan.id, "expansion_ids": [seafarers.id], "query": "ships robber"}
    llm = FakeLLMProvider(
        [
            RULES,
            tool_reply("find_games", query="catan"),
            tool_reply("search_rules", "call_2", **search),
            "No: the pirate blocks ships [Seafarers p. 3].",
        ]
    )

    state = await graph.ainvoke(QUESTION, CONFIG, context=chat_context(llm, sessionmaker))

    assert [type(message).__name__ for message in state["messages"]] == [
        "HumanMessage",
        "AIMessage",
        "ToolMessage",
        "AIMessage",
        "ToolMessage",
        "AIMessage",
    ]
    assert state["messages"][-1].text == "No: the pirate blocks ships [Seafarers p. 3]."
    # The citations come back from the checkpoint with their search's message.
    assert {citation["game_name"] for citation in state["messages"][4].artifact} == {
        "Catan",
        "Seafarers",
    }
    assert (state["game_id"], state["expansion_ids"]) == (catan.id, [seafarers.id])


async def test_graph_asks_the_users_question_and_routes_the_answer_back_to_the_agent(
    db_session: AsyncSession, sessionmaker: async_sessionmaker[AsyncSession]
) -> None:
    catan, seafarers = await _add_catan(db_session)
    graph = build_graph(InMemorySaver())
    question = {
        "question": "Which expansions are in play?",
        "options": ["Seafarers"],
        "multiple": True,
    }
    search = {"game_id": catan.id, "expansion_ids": [seafarers.id], "query": "ships robber"}
    llm = FakeLLMProvider(
        [
            RULES,
            tool_reply("find_games", query="catan"),
            tool_reply("ask_user", "call_2", **question),
            RULES,
            tool_reply("search_rules", "call_3", **search),
            "No: the pirate blocks ships [Seafarers p. 3].",
        ]
    )
    context = chat_context(llm, sessionmaker)

    stopped = await graph.ainvoke(QUESTION, CONFIG, context=context)
    [asked] = stopped["__interrupt__"]
    state = await graph.ainvoke(Command(resume="Seafarers"), CONFIG, context=context)

    assert asked.value == question
    [answer] = [
        message
        for message in state["messages"]
        if isinstance(message, ToolMessage) and message.name == "ask_user"
    ]
    assert (answer.tool_call_id, answer.text) == ("call_2", "Seafarers")
    # The router reads the answer after the agent's question.
    _, router_call = llm.calls
    assert "Assistant: Which expansions are in play?\n\nUser: Seafarers" in str(
        router_call.parts[0]
    )
    assert state["messages"][-1].text == "No: the pirate blocks ships [Seafarers p. 3]."


async def test_graph_searches_the_chats_game_without_finding_it_again(
    db_session: AsyncSession, sessionmaker: async_sessionmaker[AsyncSession]
) -> None:
    catan, seafarers = await _add_catan(db_session)
    graph = build_graph(InMemorySaver())
    # Set as the chat API will set it when the user picks the game.
    await graph.aupdate_state(CONFIG, {"game_id": catan.id, "expansion_ids": [seafarers.id]})
    search = {"game_id": catan.id, "expansion_ids": [seafarers.id], "query": "ships robber"}
    llm = FakeLLMProvider(
        [RULES, tool_reply("search_rules", "call_1", **search), "No [Seafarers p. 3]."]
    )

    await graph.ainvoke(QUESTION, CONFIG, context=chat_context(llm, sessionmaker))

    first_call = llm.chat_calls[0]
    assert first_call.messages[-1] == SystemMessage(format_scope(catan, [seafarers]))


async def test_graph_moves_the_scope_to_another_game_the_user_asks_about(
    db_session: AsyncSession, sessionmaker: async_sessionmaker[AsyncSession]
) -> None:
    catan, seafarers = await _add_catan(db_session)
    pandemic = await add_game(db_session, "Pandemic")
    await add_rulebook(db_session, pandemic, chunks=["Place research stations during setup."])
    graph = build_graph(InMemorySaver())
    await graph.aupdate_state(CONFIG, {"game_id": catan.id, "expansion_ids": [seafarers.id]})
    search = {"game_id": pandemic.id, "expansion_ids": [], "query": "setup"}
    llm = FakeLLMProvider(
        [
            RULES,
            tool_reply("find_games", query="pandemic"),
            tool_reply("search_rules", "call_2", **search),
            "Place a research station in Atlanta [Pandemic p. 3].",
        ]
    )

    state = await graph.ainvoke(
        {"messages": [HumanMessage("How do you set up Pandemic?")]},
        CONFIG,
        context=chat_context(llm, sessionmaker),
    )

    assert (state["game_id"], state["expansion_ids"]) == (pandemic.id, [])


async def test_graph_makes_the_agent_answer_once_its_tool_rounds_are_used(
    db_session: AsyncSession, sessionmaker: async_sessionmaker[AsyncSession]
) -> None:
    await _add_catan(db_session)
    graph = build_graph(InMemorySaver())
    rounds = get_settings().agent_tool_rounds
    lookups = [tool_reply("find_games", f"call_{index}", query="catan") for index in range(rounds)]
    llm = FakeLLMProvider([RULES, *lookups, "I couldn't find that in the rulebook."])

    state = await graph.ainvoke(QUESTION, CONFIG, context=chat_context(llm, sessionmaker))

    assert len(llm.chat_calls) == rounds + 1
    # Nothing left to look up: only the web search can still be offered.
    assert [tool.name for tool in llm.chat_calls[-1].tools] == ["offer_web_search"]
    assert state["messages"][-1].text == "I couldn't find that in the rulebook."
