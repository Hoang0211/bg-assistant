from langchain_core.messages import AIMessage, HumanMessage, SystemMessage, ToolMessage
from langchain_core.messages.tool import tool_call
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.chat.nodes.rules_agent import rules_agent, run_tools
from app.chat.prompts import format_scope
from app.chat.state import ChatState, Citation
from app.chat.tools import find_games, format_games
from app.config import get_settings
from app.db.models import Chunk
from app.llm.fake import FakeLLMProvider
from tests.helpers import RecordingReranker, add_game, add_rulebook, chat_runtime

QUESTION = HumanMessage("Can ships move past the robber?")


def _state(call_name: str, **args: object) -> ChatState:
    """The conversation with the agent's call to one tool last."""
    call = AIMessage("", tool_calls=[tool_call(name=call_name, args=args, id="call_1")])
    return {"messages": [QUESTION, call]}


async def test_rules_agent_tells_the_agent_which_game_the_chat_is_about(
    db_session: AsyncSession, sessionmaker: async_sessionmaker[AsyncSession]
) -> None:
    catan = await add_game(db_session, "Catan")
    seafarers = await add_game(db_session, "Seafarers", base=catan)
    await add_game(db_session, "Cities & Knights", base=catan)
    llm = FakeLLMProvider(["No: the pirate blocks ships [Seafarers p. 6]."])
    state: ChatState = {
        "messages": [QUESTION],
        "game_id": catan.id,
        "expansion_ids": [seafarers.id],
    }

    await rules_agent(state, chat_runtime(llm, sessionmaker))

    assert llm.chat_calls[0].messages == [QUESTION, SystemMessage(format_scope(catan, [seafarers]))]


async def test_run_tools_returns_the_games_found(
    db_session: AsyncSession, sessionmaker: async_sessionmaker[AsyncSession]
) -> None:
    await add_game(db_session, "Catan")
    families = await find_games(db_session, get_settings(), "catan")

    update = await run_tools(
        _state("find_games", query="catan"), chat_runtime(FakeLLMProvider([]), sessionmaker)
    )

    assert update == {
        "messages": [ToolMessage(format_games(families), tool_call_id="call_1", name="find_games")]
    }


async def test_run_tools_returns_the_excerpts_with_their_citations_and_saves_the_scope(
    db_session: AsyncSession, sessionmaker: async_sessionmaker[AsyncSession]
) -> None:
    catan = await add_game(db_session, "Catan")
    seafarers = await add_game(db_session, "Seafarers", base=catan)
    rulebook = await add_rulebook(db_session, seafarers, chunks=["Ships can't pass the pirate."])
    chunk_id = (
        await db_session.scalars(select(Chunk.id).where(Chunk.rulebook_id == rulebook.id))
    ).one()
    state = _state("search_rules", game_id=catan.id, expansion_ids=[seafarers.id], query="ships")

    update = await run_tools(state, chat_runtime(FakeLLMProvider([]), sessionmaker))

    [message] = update.get("messages", [])
    assert isinstance(message, ToolMessage)
    assert message.text == "[Seafarers (expansion) › Rules, p. 3]\nShips can't pass the pirate."
    assert message.artifact == [
        Citation(
            chunk_id=chunk_id,
            rulebook_id=rulebook.id,
            game_name="Seafarers",
            section_path="Rules",
            page_start=3,
            page_end=3,
        )
    ]
    assert (update.get("game_id"), update.get("expansion_ids")) == (catan.id, [seafarers.id])


async def test_run_tools_searches_with_the_chats_reranker(
    db_session: AsyncSession, sessionmaker: async_sessionmaker[AsyncSession]
) -> None:
    catan = await add_game(db_session, "Catan")
    await add_rulebook(db_session, catan, chunks=["Ships can't pass the pirate."])
    reranker = RecordingReranker()
    state = _state("search_rules", game_id=catan.id, expansion_ids=[], query="ships")

    await run_tools(state, chat_runtime(FakeLLMProvider([]), sessionmaker, reranker=reranker))

    assert reranker.calls == [("ships", ["Ships can't pass the pirate."])]


async def test_run_tools_saves_no_scope_when_a_search_finds_nothing(
    db_session: AsyncSession, sessionmaker: async_sessionmaker[AsyncSession]
) -> None:
    catan = await add_game(db_session, "Catan")
    state = _state("search_rules", game_id=catan.id, expansion_ids=[], query="ships")

    update = await run_tools(state, chat_runtime(FakeLLMProvider([]), sessionmaker))

    [message] = update.get("messages", [])
    assert message.text == "None of these games has a searchable rulebook."
    # With no scope keys in the update, LangGraph keeps the chat's scope as it was.
    assert "game_id" not in update and "expansion_ids" not in update
