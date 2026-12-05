from collections.abc import Callable

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.chat.nodes.router import RouteChoice
from app.chat.prompts import WEB_LABEL
from app.chat.terminal import PROMPT, chat
from app.db.models import Conversation
from app.llm.base import ChatReply, ToolCall, Usage
from app.llm.fake import FakeLLMProvider
from app.services.conversations import thread_config
from tests.helpers import chat_context, postgres_graph

ROBBER = "Can the robber go on the desert?"
OFFER = ChatReply(
    "Not covered.",
    True,
    Usage(0, 0, 0, 0),
    [ToolCall("call_1", "offer_web_search", {"query": "catan robber desert"})],
)


def _typing(*lines: str, end: type[BaseException] = EOFError) -> Callable[[str], str]:
    """Types each line at the prompt in turn, then ends the input, as Ctrl+Z and Enter would (or
    Ctrl+C, with `KeyboardInterrupt`)."""
    typed = iter(lines)

    def read(prompt: str) -> str:
        assert prompt == PROMPT
        try:
            return next(typed)
        except StopIteration:
            raise end from None

    return read


async def test_chat_ends_on_ctrl_c_with_no_conversation_when_nothing_was_sent(
    db_session: AsyncSession, database_url: str, capsys: pytest.CaptureFixture[str]
) -> None:
    async with postgres_graph(database_url) as graph:
        await chat(
            db_session,
            graph,
            chat_context(FakeLLMProvider([])),
            read=_typing(end=KeyboardInterrupt),
        )

    assert capsys.readouterr().out == "\n"
    assert await db_session.scalar(select(Conversation)) is None


async def test_chat_starts_a_conversation_on_the_first_message_and_prints_the_reply(
    db_session: AsyncSession, database_url: str, capsys: pytest.CaptureFixture[str]
) -> None:
    llm = FakeLLMProvider([RouteChoice(route="other"), "Hello!"])

    async with postgres_graph(database_url) as graph:
        await chat(db_session, graph, chat_context(llm), read=_typing(" ", "Hi!"))

    conversation = await db_session.scalar(select(Conversation))
    assert conversation is not None
    assert conversation.title == "Hi!"
    assert capsys.readouterr().out == (
        f"[conversation {conversation.id}]\n"
        "[other]\n"
        "Hello!\n"
        "\n"
        f"To continue this chat: just chat --conversation {conversation.id}\n"
    )


async def test_chat_sends_the_option_a_letter_picks_as_the_answer_to_a_reply_s_question(
    db_session: AsyncSession, database_url: str, capsys: pytest.CaptureFixture[str]
) -> None:
    llm = FakeLLMProvider([RouteChoice(route="rules_question"), OFFER, "Yes."])

    async with postgres_graph(database_url) as graph:
        await chat(db_session, graph, chat_context(llm), read=_typing(ROBBER, "a"))

    out = capsys.readouterr().out
    assert "Not covered.\nSearch the web for this?\n  a) Search the web\n" in out
    # The letter answered with the option's own text, so the graph searched the web.
    assert f"{WEB_LABEL}Yes.\n" in out


async def test_chat_continues_a_conversation_with_a_new_message(
    db_session: AsyncSession, database_url: str, capsys: pytest.CaptureFixture[str]
) -> None:
    llm = FakeLLMProvider(
        [RouteChoice(route="other"), "Hello!", RouteChoice(route="other"), "Bye!"]
    )
    async with postgres_graph(database_url) as graph:
        await chat(db_session, graph, chat_context(llm), read=_typing("Hi!"))
        conversation = await db_session.scalar(select(Conversation))
        assert conversation is not None
        capsys.readouterr()

        await chat(db_session, graph, chat_context(llm), conversation.id, _typing("Goodbye."))

    assert capsys.readouterr().out.startswith(
        f"[conversation {conversation.id}: Hi!]\n[other]\nBye!\n"
    )
    # The reply was written with the earlier messages too.
    assert [message.text for message in llm.chat_calls[1].messages] == [
        "Hi!",
        "Hello!",
        "Goodbye.",
    ]


async def test_chat_continues_a_conversation_at_its_waiting_question(
    db_session: AsyncSession, database_url: str, capsys: pytest.CaptureFixture[str]
) -> None:
    llm = FakeLLMProvider([RouteChoice(route="rules_question"), OFFER, "Yes."])
    async with postgres_graph(database_url) as graph:
        await chat(db_session, graph, chat_context(llm), read=_typing(ROBBER))
        conversation = await db_session.scalar(select(Conversation))
        assert conversation is not None
        capsys.readouterr()

        await chat(db_session, graph, chat_context(llm), conversation.id, _typing("a"))
        state = await graph.aget_state(thread_config(conversation.id))

    out = capsys.readouterr().out
    assert out.startswith(
        f"[conversation {conversation.id}: {ROBBER}]\n"
        "Search the web for this?\n"
        "  a) Search the web\n"
    )
    # The letter answered with the option's own text, so the graph searched the web.
    assert state.values["messages"][-1].text == WEB_LABEL + "Yes."
    assert f"{WEB_LABEL}Yes.\n" in out
