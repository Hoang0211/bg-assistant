import asyncio
import logging
from collections.abc import AsyncIterator, Sequence
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from langchain_core.messages import BaseMessage, HumanMessage
from langchain_core.runnables import RunnableConfig
from langgraph.checkpoint.base import BaseCheckpointSaver, CheckpointTuple
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.chat.graph import ChatGraph
from app.chat.history import HistoryMessage
from app.chat.nodes.router import RouteChoice
from app.chat.prompts import (
    RUN_FAILED_ERROR,
    TOO_LONG_ERROR,
    UNRUN_CALL_RESULT,
    WEB_OPTIONS,
    WEB_QUESTION,
)
from app.chat.state import ChatState
from app.chat.streaming import ClarificationEvent, DoneEvent, ErrorEvent, RouteEvent
from app.config import get_settings
from app.db.models import Conversation
from app.llm.base import (
    ChatReply,
    ContextTooLongError,
    ReasoningEffort,
    TextHandler,
    Tool,
    ToolCall,
    Usage,
)
from app.llm.fake import FakeLLMProvider, Reply
from app.services.conversations import (
    ConversationNotFoundError,
    InvalidScopeError,
    SavedChat,
    create_conversation,
    delete_conversation,
    get_conversation,
    list_conversations,
    rename_conversation,
    saved_chat,
    send_message,
    thread_config,
    waiting_question,
)
from tests.helpers import add_game, chat_context, postgres_graph

SETTINGS = get_settings()
LONG_AGO = datetime(2026, 1, 1, tzinfo=UTC)
HI: ChatState = {"messages": [HumanMessage("Hi!")]}
ROBBER: ChatState = {"messages": [HumanMessage("Can the robber go on the desert?")]}
# The agent says the rulebook doesn't cover it, and offers a web search in the same reply.
OFFER = ChatReply(
    "Not covered.",
    True,
    Usage(0, 0, 0, 0),
    [ToolCall("call_1", "offer_web_search", {"query": "catan robber desert"})],
)
WEB = ClarificationEvent(question=WEB_QUESTION, options=WEB_OPTIONS, multiple=False)


async def _add_conversation(
    db_session: AsyncSession, title: str = "Hi!", updated_at: datetime = LONG_AGO
) -> Conversation:
    conversation = Conversation(title=title, updated_at=updated_at)
    db_session.add(conversation)
    await db_session.flush()
    return conversation


async def _add_used(db_session: AsyncSession, graph: ChatGraph, count: int) -> list[Conversation]:
    """`count` conversations with saved state, used in the reverse order they were made in, so
    the least recently used is the last one: the newest id, not the oldest."""
    conversations = [
        await _add_conversation(db_session, f"Chat {index}", LONG_AGO - timedelta(minutes=index))
        for index in range(count)
    ]
    for conversation in conversations:
        await graph.aupdate_state(
            thread_config(conversation.id), {"messages": [HumanMessage(conversation.title)]}
        )
    return conversations


async def _ask_web_question(
    graph: ChatGraph,
    thread_id: int,
    sessionmaker: async_sessionmaker[AsyncSession] | None = None,
) -> None:
    """Run the robber question until it stops on the web search offer; a conversation about a
    game needs the sessionmaker, for the agent to look the game up."""
    llm = FakeLLMProvider([RouteChoice(route="rules_question"), OFFER])
    await graph.ainvoke(ROBBER, thread_config(thread_id), context=chat_context(llm, sessionmaker))


async def _sent(
    db_session: AsyncSession,
    graph: ChatGraph,
    conversation: Conversation,
    text: str,
    *replies: Reply,
) -> list[Any]:
    """Every event of the run the text starts, with the fake LLM giving the replies."""
    context = chat_context(FakeLLMProvider(replies))
    return [event async for event in send_message(db_session, graph, conversation, text, context)]


async def _saved(graph: ChatGraph, config: RunnableConfig) -> bool:
    return bool((await graph.aget_state(config)).values)


def _checkpointer(graph: ChatGraph) -> BaseCheckpointSaver[str]:
    checkpointer = graph.checkpointer
    assert isinstance(checkpointer, BaseCheckpointSaver)
    return checkpointer


async def test_list_conversations_returns_them_most_recently_used_first(
    db_session: AsyncSession,
) -> None:
    old = await _add_conversation(db_session, "Old", LONG_AGO)
    new = await _add_conversation(db_session, "New", LONG_AGO + timedelta(days=1))

    assert list(await list_conversations(db_session)) == [new, old]


async def test_get_conversation_returns_it(db_session: AsyncSession) -> None:
    conversation = await _add_conversation(db_session)

    assert await get_conversation(db_session, conversation.id) is conversation


async def test_get_conversation_raises_for_a_missing_one(db_session: AsyncSession) -> None:
    with pytest.raises(ConversationNotFoundError):
        await get_conversation(db_session, 0)


async def test_waiting_question_returns_the_question_the_last_run_stopped_on(
    database_url: str,
) -> None:
    async with postgres_graph(database_url) as graph:
        # An id no conversation has, and no other test uses: saved state isn't rolled back.
        await _ask_web_question(graph, -1)

        question = await waiting_question(graph, -1)

    assert question == WEB


async def test_waiting_question_returns_none_when_the_last_run_asked_nothing(
    database_url: str,
) -> None:
    llm = FakeLLMProvider([RouteChoice(route="other"), "Hello!"])
    async with postgres_graph(database_url) as graph:
        await graph.ainvoke(HI, thread_config(-2), context=chat_context(llm))

        assert await waiting_question(graph, -2) is None


async def test_saved_chat_returns_the_messages_the_waiting_question_and_the_game(
    db_session: AsyncSession,
    sessionmaker: async_sessionmaker[AsyncSession],
    database_url: str,
) -> None:
    catan = await add_game(db_session, "Catan")
    seafarers = await add_game(db_session, "Seafarers", base=catan)

    async with postgres_graph(database_url) as graph:
        scope = {"game_id": catan.id, "expansion_ids": [seafarers.id]}
        await graph.aupdate_state(thread_config(-3), scope)
        await _ask_web_question(graph, -3, sessionmaker)

        saved = await saved_chat(graph, -3)

    assert saved == SavedChat(
        messages=[
            HistoryMessage(role="user", text="Can the robber go on the desert?"),
            HistoryMessage(role="assistant", text="Not covered."),
        ],
        question=WEB,
        game_id=catan.id,
        expansion_ids=[seafarers.id],
    )


async def test_saved_chat_has_nothing_for_a_conversation_with_no_message(
    database_url: str,
) -> None:
    async with postgres_graph(database_url) as graph:
        saved = await saved_chat(graph, -4)

    assert saved == SavedChat(messages=[], question=None, game_id=None, expansion_ids=[])


async def test_create_conversation_saves_it_titled_from_its_first_message(
    db_session: AsyncSession, database_url: str
) -> None:
    async with postgres_graph(database_url) as graph:
        conversation = await create_conversation(
            db_session, graph, SETTINGS, "How do I set up Catan?"
        )

    saved = await db_session.scalar(select(Conversation).where(Conversation.id == conversation.id))
    assert saved is not None
    assert saved.title == "How do I set up Catan?"


async def test_create_conversation_starts_it_about_the_game_given(
    db_session: AsyncSession, database_url: str
) -> None:
    catan = await add_game(db_session, "Catan")
    seafarers = await add_game(db_session, "Seafarers", base=catan)

    async with postgres_graph(database_url) as graph:
        conversation = await create_conversation(
            db_session, graph, SETTINGS, "Hi!", catan.id, [seafarers.id]
        )

        saved = await saved_chat(graph, conversation.id)

    assert (saved.game_id, saved.expansion_ids) == (catan.id, [seafarers.id])


async def test_create_conversation_accepts_an_expansion_whose_base_game_is_not_in_the_library(
    db_session: AsyncSession, database_url: str
) -> None:
    expansion = await add_game(db_session, "Seafarers")
    expansion.is_expansion = True

    async with postgres_graph(database_url) as graph:
        conversation = await create_conversation(db_session, graph, SETTINGS, "Hi!", expansion.id)

        saved = await saved_chat(graph, conversation.id)

    assert saved.game_id == expansion.id


@pytest.mark.parametrize(
    "case",
    ["no such game", "an expansion as the game", "another game's expansion", "no game"],
)
async def test_create_conversation_raises_for_games_the_rules_agent_cannot_search_together(
    case: str, db_session: AsyncSession, database_url: str
) -> None:
    catan = await add_game(db_session, "Catan")
    seafarers = await add_game(db_session, "Seafarers", base=catan)
    azul = await add_game(db_session, "Azul")
    scope, message = {
        "no such game": ((0, []), "game 0 does not exist"),
        "an expansion as the game": (
            (seafarers.id, []),
            f"Seafarers is an expansion of game {catan.id}: choose that game, with Seafarers as "
            "an expansion",
        ),
        "another game's expansion": (
            (azul.id, [seafarers.id]),
            f"games {seafarers.id} aren't expansions of Azul",
        ),
        "no game": ((None, [seafarers.id]), "expansions need the game they belong to"),
    }[case]

    async with postgres_graph(database_url) as graph:
        with pytest.raises(InvalidScopeError) as raised:
            await create_conversation(db_session, graph, SETTINGS, "Hi!", *scope)

    assert str(raised.value) == message
    assert list(await db_session.scalars(select(Conversation))) == []


async def test_create_conversation_deletes_the_least_recently_used_past_the_cap_with_its_state(
    db_session: AsyncSession, database_url: str
) -> None:
    async with postgres_graph(database_url) as graph:
        used = await _add_used(db_session, graph, SETTINGS.max_conversations)

        new = await create_conversation(db_session, graph, SETTINGS, "Hi!")

        least_used, kept = used[-1], used[:-1]
        assert not await _saved(graph, thread_config(least_used.id))
        assert all([await _saved(graph, thread_config(c.id)) for c in kept])
    ids = set(await db_session.scalars(select(Conversation.id)))
    assert ids == {conversation.id for conversation in kept} | {new.id}


async def test_create_conversation_deletes_saved_state_an_earlier_delete_left_behind(
    db_session: AsyncSession, database_url: str
) -> None:
    left_behind: RunnableConfig = {"configurable": {"thread_id": "left-behind"}}
    async with postgres_graph(database_url) as graph:
        await graph.aupdate_state(left_behind, {"messages": [HumanMessage("Hi!")]})

        await create_conversation(db_session, graph, SETTINGS, "Hi!")

        assert not await _saved(graph, left_behind)


async def test_create_conversation_keeps_every_saved_state_when_its_commit_fails(
    db_session: AsyncSession, database_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def fail() -> None:
        raise RuntimeError("the database went away")

    async with postgres_graph(database_url) as graph:
        used = await _add_used(db_session, graph, SETTINGS.max_conversations)
        monkeypatch.setattr(db_session, "commit", fail)

        with pytest.raises(RuntimeError):
            await create_conversation(db_session, graph, SETTINGS, "Hi!")

        # The rows weren't deleted, so no conversation may lose its messages.
        assert all([await _saved(graph, thread_config(c.id)) for c in used])


async def test_create_conversation_deletes_it_again_when_saving_its_game_fails(
    db_session: AsyncSession, database_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    catan = await add_game(db_session, "Catan")

    async def fail(*args: Any, **kwargs: Any) -> None:
        raise RuntimeError("the database went away")

    async with postgres_graph(database_url) as graph:
        monkeypatch.setattr(graph, "aupdate_state", fail)

        with pytest.raises(RuntimeError):
            await create_conversation(db_session, graph, SETTINGS, "Hi!", catan.id)

    assert list(await db_session.scalars(select(Conversation))) == []


async def test_create_conversation_still_creates_it_when_deleting_saved_state_fails(
    db_session: AsyncSession,
    database_url: str,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    async def fail(thread_id: str) -> None:
        raise RuntimeError("the database went away")

    async with postgres_graph(database_url) as graph:
        used = await _add_used(db_session, graph, SETTINGS.max_conversations)
        monkeypatch.setattr(_checkpointer(graph), "adelete_thread", fail)

        with caplog.at_level(logging.ERROR):
            new = await create_conversation(db_session, graph, SETTINGS, "Hi!")

        least_used = used[-1]
        # Left behind for the next cleanup, and shown by no conversation.
        assert await _saved(graph, thread_config(least_used.id))
    assert await db_session.get(Conversation, least_used.id) is None
    assert await db_session.get(Conversation, new.id) is new
    assert f"could not delete the saved state of thread {least_used.id}" in caplog.text


async def test_rename_conversation_changes_its_title_but_not_when_it_was_used(
    db_session: AsyncSession,
) -> None:
    conversation = await _add_conversation(db_session)

    renamed = await rename_conversation(db_session, conversation, "Catan setup")

    saved = await db_session.scalar(select(Conversation).where(Conversation.id == conversation.id))
    assert saved is renamed
    assert (renamed.title, renamed.updated_at) == ("Catan setup", LONG_AGO)


async def test_delete_conversation_deletes_its_row_then_its_saved_state(
    db_session: AsyncSession, database_url: str
) -> None:
    async with postgres_graph(database_url) as graph:
        [conversation] = await _add_used(db_session, graph, 1)

        await delete_conversation(db_session, graph, conversation)

        assert not await _saved(graph, thread_config(conversation.id))
    assert list(await db_session.scalars(select(Conversation))) == []


async def test_delete_conversation_keeps_the_saved_state_of_a_chat_made_while_it_cleans_up(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch, database_url: str
) -> None:
    deleted = await _add_conversation(db_session)

    async with postgres_graph(database_url) as graph:
        checkpointer = _checkpointer(graph)
        list_threads = checkpointer.alist
        made: list[Conversation] = []

        async def list_while_another_tab_makes_a_chat(
            config: RunnableConfig | None, **kwargs: Any
        ) -> AsyncIterator[CheckpointTuple]:
            # Another tab makes a chat, its row and then its saved state, as the cleanup starts
            # reading the saved threads.
            made.append(await _add_conversation(db_session, "New chat"))
            await graph.aupdate_state(thread_config(made[0].id), HI)
            async for saved in list_threads(config, **kwargs):
                yield saved

        monkeypatch.setattr(checkpointer, "alist", list_while_another_tab_makes_a_chat)
        await delete_conversation(db_session, graph, deleted)

        # Not taken for a deleted chat's leftover: its row was there before its saved state.
        assert await _saved(graph, thread_config(made[0].id))


async def test_send_message_marks_it_used_and_keeps_only_its_latest_checkpoint(
    db_session: AsyncSession, database_url: str
) -> None:
    conversation = await _add_conversation(db_session)

    async with postgres_graph(database_url) as graph:
        events = await _sent(
            db_session, graph, conversation, "Hi!", RouteChoice(route="other"), "Hello!"
        )
        config = thread_config(conversation.id)
        checkpoints = [saved async for saved in _checkpointer(graph).alist(config)]
        state = await graph.aget_state(config)

    assert events[-1] == DoneEvent()
    assert conversation.updated_at > LONG_AGO
    assert len(checkpoints) == 1
    assert [message.text for message in state.values["messages"]] == ["Hi!", "Hello!"]


async def test_send_message_answers_the_question_the_conversation_waits_on(
    db_session: AsyncSession, database_url: str
) -> None:
    conversation = await _add_conversation(db_session)

    async with postgres_graph(database_url) as graph:
        await _ask_web_question(graph, conversation.id)

        await _sent(db_session, graph, conversation, "No thanks", "Sure.")

        state = await graph.aget_state(thread_config(conversation.id))

    # The answer is the offer's result, not a new message.
    assert [type(message).__name__ for message in state.values["messages"][-2:]] == [
        "ToolMessage",
        "AIMessage",
    ]
    assert [message.text for message in state.values["messages"][-2:]] == ["No thanks", "Sure."]


@pytest.mark.parametrize(
    ("error", "message"),
    [
        (ContextTooLongError("too long"), TOO_LONG_ERROR),
        (RuntimeError("the network went away"), RUN_FAILED_ERROR),
    ],
)
async def test_send_message_ends_with_an_error_event_when_the_run_fails(
    error: Exception,
    message: str,
    db_session: AsyncSession,
    database_url: str,
    caplog: pytest.LogCaptureFixture,
) -> None:
    conversation = await _add_conversation(db_session)

    async with postgres_graph(database_url) as graph:
        with caplog.at_level(logging.WARNING):
            events = await _sent(
                db_session, graph, conversation, "Hi!", RouteChoice(route="other"), error
            )

    assert events == [RouteEvent(route="other"), ErrorEvent(message=message)]
    assert f"conversation {conversation.id}" in caplog.text


@pytest.mark.parametrize(
    ("target", "method"),
    [("graph", "aget_state"), ("session", "execute")],
    ids=["reading the saved state", "marking it used"],
)
async def test_send_message_ends_with_an_error_event_when_the_setup_before_the_run_fails(
    target: str,
    method: str,
    db_session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
    database_url: str,
    caplog: pytest.LogCaptureFixture,
) -> None:
    async def fail(*args: object, **kwargs: object) -> None:
        raise RuntimeError("the database went away")

    conversation = await _add_conversation(db_session)

    async with postgres_graph(database_url) as graph:
        monkeypatch.setattr({"graph": graph, "session": db_session}[target], method, fail)
        with caplog.at_level(logging.ERROR):
            events = await _sent(db_session, graph, conversation, "Hi!")

    # The response has already started, so the client learns of the failure only from the stream.
    assert events == [ErrorEvent(message=RUN_FAILED_ERROR)]
    assert f"a run of conversation {conversation.id} failed" in caplog.text


async def test_send_message_still_ends_with_done_when_pruning_the_checkpoints_fails(
    db_session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
    database_url: str,
    caplog: pytest.LogCaptureFixture,
) -> None:
    async def fail(thread_ids: object) -> None:
        raise RuntimeError("the database went away")

    conversation = await _add_conversation(db_session)

    async with postgres_graph(database_url) as graph:
        monkeypatch.setattr(_checkpointer(graph), "aprune", fail)
        with caplog.at_level(logging.ERROR):
            events = await _sent(
                db_session, graph, conversation, "Hi!", RouteChoice(route="other"), "Hello!"
            )

    assert events[-1] == DoneEvent()
    assert f"could not prune the checkpoints of conversation {conversation.id}" in caplog.text


class _StallingLLM(FakeLLMProvider):
    """Routes the message to the short reply, writes its first word, then waits until the run
    is stopped."""

    def __init__(self) -> None:
        super().__init__([RouteChoice(route="other")])
        self.writing = asyncio.Event()

    async def chat(
        self,
        model: str,
        instructions: str,
        messages: Sequence[BaseMessage],
        tools: Sequence[Tool],
        max_output_tokens: int,
        reasoning_effort: ReasoningEffort,
        on_text: TextHandler,
        web_search: bool = False,
    ) -> ChatReply:
        on_text("When ")
        self.writing.set()
        await asyncio.Event().wait()
        raise AssertionError("a stopped run never gets here")


async def test_send_message_stopped_mid_reply_keeps_the_message_and_lets_the_next_one_run(
    db_session: AsyncSession, database_url: str
) -> None:
    conversation = await _add_conversation(db_session)
    llm = _StallingLLM()

    async def run(graph: ChatGraph) -> None:
        context = chat_context(llm)
        async for _ in send_message(db_session, graph, conversation, "How do I set up?", context):
            pass

    async with postgres_graph(database_url) as graph:
        # Cancelled as the API cancels it when the client goes, such as when the user stops it.
        stopped = asyncio.create_task(run(graph))
        await asyncio.wait_for(llm.writing.wait(), timeout=10)
        stopped.cancel()
        with pytest.raises(asyncio.CancelledError):
            await stopped

        events = await _sent(
            db_session, graph, conversation, "Hi!", RouteChoice(route="other"), "Hello!"
        )
        state = await graph.aget_state(thread_config(conversation.id))

    assert events[-1] == DoneEvent()
    # The stopped reply saved nothing; its message stays, so the model sees it went unanswered.
    assert [(type(m).__name__, m.text) for m in state.values["messages"]] == [
        ("HumanMessage", "How do I set up?"),
        ("HumanMessage", "Hi!"),
        ("AIMessage", "Hello!"),
    ]


async def test_send_message_answers_the_tool_calls_its_failed_run_left_open(
    db_session: AsyncSession, database_url: str
) -> None:
    conversation = await _add_conversation(db_session)
    calls = [ToolCall(f"call_{n}", "find_games", {"query": "catan"}) for n in (1, 2)]
    lookup = ChatReply("", True, Usage(0, 0, 0, 0), calls)

    async with postgres_graph(database_url) as graph:
        # The lookup fails: the test context's sessions are bound to no database.
        failed = await _sent(
            db_session,
            graph,
            conversation,
            "Can I trade?",
            RouteChoice(route="rules_question"),
            lookup,
        )
        await _sent(db_session, graph, conversation, "Hi!", RouteChoice(route="other"), "Hello!")
        state = await graph.aget_state(thread_config(conversation.id))

    assert failed[-1] == ErrorEvent(message=RUN_FAILED_ERROR)
    # OpenAI refuses a history with a call and no result, so each call gets one before "Hi!".
    call, *results, message = state.values["messages"][1:5]
    assert [result["id"] for result in call.tool_calls] == ["call_1", "call_2"]
    assert [(type(result).__name__, result.tool_call_id, result.text) for result in results] == [
        ("ToolMessage", "call_1", UNRUN_CALL_RESULT),
        ("ToolMessage", "call_2", UNRUN_CALL_RESULT),
    ]
    assert message.text == "Hi!"
