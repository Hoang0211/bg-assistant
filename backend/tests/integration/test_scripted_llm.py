"""The scripted fake the app runs with `LLM_PROVIDER=fake`, driving the real chat graph through
the API, as the end-to-end tests do."""

import json
from collections.abc import AsyncIterator
from typing import Any

import pytest
from httpx2 import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.api.deps import get_chat_context, get_chat_graph
from app.chat.graph import ChatGraph
from app.llm.scripted import WHICH_GAME, ScriptedLLMProvider
from app.main import app
from tests.helpers import add_game, add_rulebook, chat_context, postgres_graph

QUESTION = "How do I win at Harbor?"


@pytest.fixture
async def graph(
    database_url: str, sessionmaker: async_sessionmaker[AsyncSession]
) -> AsyncIterator[ChatGraph]:
    """The chat graph saving to the test database, with every run using the scripted fake."""
    async with postgres_graph(database_url) as graph:
        app.dependency_overrides[get_chat_graph] = lambda: graph
        app.dependency_overrides[get_chat_context] = lambda: chat_context(
            ScriptedLLMProvider(), sessionmaker
        )
        yield graph


async def _send(client: AsyncClient, conversation_id: int, text: str) -> list[dict[str, Any]]:
    """Each event of the reply to the message."""
    response = await client.post(f"/api/chat/{conversation_id}/messages", json={"text": text})
    assert response.status_code == 200, response.text
    lines = response.text.splitlines()
    return [json.loads(line.removeprefix("data: ")) for line in lines if line.startswith("data: ")]


def _of_type(events: list[dict[str, Any]], kind: str) -> list[dict[str, Any]]:
    return [event for event in events if event["type"] == kind]


async def test_a_chat_asks_which_game_then_answers_citing_the_game_picked(
    api_client: AsyncClient, db_session: AsyncSession, graph: ChatGraph
) -> None:
    await add_rulebook(
        db_session, await add_game(db_session, "Harbor"), chunks=["Most coins wins."]
    )
    junior = await add_game(db_session, "Harbor Junior")
    rulebook = await add_rulebook(db_session, junior, chunks=["The first to 5 ships wins."])
    created = await api_client.post("/api/chat", json={"message": QUESTION})
    conversation_id = created.json()["id"]

    asked = await _send(api_client, conversation_id, QUESTION)
    answered = await _send(api_client, conversation_id, "Harbor Junior")

    assert _of_type(asked, "clarification") == [
        {
            "type": "clarification",
            "question": WHICH_GAME,
            "options": ["Harbor", "Harbor Junior"],
            "multiple": False,
        }
    ]
    [citations] = _of_type(answered, "citations")
    assert [citation["rulebook_id"] for citation in citations["citations"]] == [rulebook.id]
    text = "".join(event["text"] for event in _of_type(answered, "token"))
    assert text == "The rulebook covers this under Rules [Harbor Junior p. 3]."
    detail = (await api_client.get(f"/api/chat/{conversation_id}")).json()
    assert (detail["game_id"], detail["question"]) == (junior.id, None)
