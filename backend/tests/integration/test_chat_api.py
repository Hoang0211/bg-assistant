import json
from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from httpx2 import AsyncClient, Response
from langchain_core.messages import SystemMessage
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.api.deps import get_chat_context, get_chat_graph
from app.chat.graph import ChatGraph
from app.chat.nodes.router import RouteChoice
from app.chat.prompts import WEB_OPTIONS, WEB_QUESTION, format_scope
from app.db.models import Conversation
from app.llm.base import ChatReply, ToolCall, Usage
from app.llm.fake import FakeLLMProvider, Reply
from app.main import app
from tests.helpers import add_game, chat_context, postgres_graph

LONG_AGO = datetime(2026, 1, 1, tzinfo=UTC)
ROBBER = "Can the robber go on the desert?"
# The agent says the rulebook doesn't cover it, and offers a web search in the same reply.
OFFER = ChatReply(
    "Not covered.",
    True,
    Usage(0, 0, 0, 0),
    [ToolCall("call_1", "offer_web_search", {"query": "catan robber desert"})],
)
WEB = {"type": "clarification", "question": WEB_QUESTION, "options": WEB_OPTIONS, "multiple": False}


@pytest.fixture
async def graph(database_url: str) -> AsyncIterator[ChatGraph]:
    """The chat graph every request uses, saving to the test database."""
    async with postgres_graph(database_url) as graph:
        app.dependency_overrides[get_chat_graph] = lambda: graph
        yield graph


def _use_llm(sessionmaker: async_sessionmaker[AsyncSession], *replies: Reply) -> FakeLLMProvider:
    """Make every chat run use a fake LLM giving the replies, and the test's sessions."""
    llm = FakeLLMProvider(replies)
    app.dependency_overrides[get_chat_context] = lambda: chat_context(llm, sessionmaker)
    return llm


async def _create(client: AsyncClient, message: str = "Hi!", **scope: object) -> dict[str, Any]:
    response = await client.post("/api/chat", json={"message": message, **scope})
    assert response.status_code == 201, response.text
    body: dict[str, Any] = response.json()
    return body


def _events(response: Response) -> list[dict[str, Any]]:
    """Each server-sent event's JSON, in order."""
    lines = response.text.splitlines()
    return [json.loads(line.removeprefix("data: ")) for line in lines if line.startswith("data: ")]


async def _send(client: AsyncClient, conversation_id: int, text: str) -> Response:
    response = await client.post(f"/api/chat/{conversation_id}/messages", json={"text": text})
    assert response.status_code == 200, response.text
    return response


async def test_list_conversations_returns_them_most_recently_used_first(
    api_client: AsyncClient, db_session: AsyncSession
) -> None:
    old = Conversation(title="Old", updated_at=LONG_AGO)
    new = Conversation(title="New", updated_at=LONG_AGO + timedelta(days=1))
    db_session.add_all([old, new])
    await db_session.flush()

    response = await api_client.get("/api/chat")

    assert response.status_code == 200
    assert response.json() == [
        {"id": new.id, "title": "New", "updated_at": "2026-01-02T00:00:00Z"},
        {"id": old.id, "title": "Old", "updated_at": "2026-01-01T00:00:00Z"},
    ]


async def test_create_conversation_returns_it_titled_from_its_first_message(
    api_client: AsyncClient, graph: ChatGraph
) -> None:
    response = await api_client.post("/api/chat", json={"message": "  How do I set up Catan?"})

    assert response.status_code == 201
    body = response.json()
    assert body["title"] == "How do I set up Catan?"
    assert set(body) == {"id", "title", "updated_at"}


async def test_create_conversation_starts_it_about_the_game_given(
    api_client: AsyncClient, db_session: AsyncSession, graph: ChatGraph
) -> None:
    catan = await add_game(db_session, "Catan")
    seafarers = await add_game(db_session, "Seafarers", base=catan)

    created = await _create(api_client, game_id=catan.id, expansion_ids=[seafarers.id])

    response = await api_client.get(f"/api/chat/{created['id']}")
    assert (response.json()["game_id"], response.json()["expansion_ids"]) == (
        catan.id,
        [seafarers.id],
    )


async def test_create_conversation_returns_422_for_a_game_it_cannot_be_about(
    api_client: AsyncClient, graph: ChatGraph
) -> None:
    response = await api_client.post("/api/chat", json={"message": "Hi!", "game_id": 0})

    assert response.status_code == 422
    assert response.json() == {"detail": "game 0 does not exist"}


async def test_create_conversation_returns_422_for_a_blank_message(
    api_client: AsyncClient, graph: ChatGraph
) -> None:
    response = await api_client.post("/api/chat", json={"message": " "})

    assert response.status_code == 422


async def test_get_conversation_returns_its_messages_and_the_question_it_waits_on(
    api_client: AsyncClient, graph: ChatGraph, sessionmaker: async_sessionmaker[AsyncSession]
) -> None:
    created = await _create(api_client, ROBBER)
    _use_llm(sessionmaker, RouteChoice(route="rules_question"), OFFER)
    await _send(api_client, created["id"], ROBBER)

    response = await api_client.get(f"/api/chat/{created['id']}")

    assert response.status_code == 200
    body = response.json()
    assert (body["id"], body["title"]) == (created["id"], ROBBER)
    assert body["messages"] == [
        {
            "role": "user",
            "text": ROBBER,
            "citations": [],
            "web_sources": [],
            "recommendations": None,
        },
        {
            "role": "assistant",
            "text": "Not covered.",
            "citations": [],
            "web_sources": [],
            "recommendations": None,
        },
    ]
    assert body["question"] == WEB
    assert (body["game_id"], body["expansion_ids"]) == (None, [])


# Past each end of Postgres's `integer` too: an id no row can have.
@pytest.mark.parametrize("conversation_id", [0, 2_147_483_648, -2_147_483_649])
async def test_get_conversation_returns_404_for_a_missing_one(
    api_client: AsyncClient, graph: ChatGraph, conversation_id: int
) -> None:
    response = await api_client.get(f"/api/chat/{conversation_id}")

    assert response.status_code == 404
    assert response.json() == {"detail": f"conversation {conversation_id} does not exist"}


async def test_rename_conversation_returns_it_with_its_new_title(
    api_client: AsyncClient, graph: ChatGraph
) -> None:
    created = await _create(api_client)

    response = await api_client.patch(f"/api/chat/{created['id']}", json={"title": "Catan"})

    assert response.status_code == 200
    assert response.json() == {**created, "title": "Catan"}


async def test_rename_conversation_returns_404_for_a_missing_one(api_client: AsyncClient) -> None:
    response = await api_client.patch("/api/chat/0", json={"title": "Catan"})

    assert response.status_code == 404


async def test_rename_conversation_returns_422_for_a_blank_title(
    api_client: AsyncClient, graph: ChatGraph
) -> None:
    created = await _create(api_client)

    response = await api_client.patch(f"/api/chat/{created['id']}", json={"title": " "})

    assert response.status_code == 422


async def test_delete_conversation_deletes_it(api_client: AsyncClient, graph: ChatGraph) -> None:
    created = await _create(api_client)

    response = await api_client.delete(f"/api/chat/{created['id']}")

    assert response.status_code == 204
    assert (await api_client.get(f"/api/chat/{created['id']}")).status_code == 404


async def test_delete_conversation_returns_404_for_a_missing_one(
    api_client: AsyncClient, graph: ChatGraph
) -> None:
    response = await api_client.delete("/api/chat/0")

    assert response.status_code == 404


async def test_send_message_streams_the_reply_as_server_sent_events(
    api_client: AsyncClient, graph: ChatGraph, sessionmaker: async_sessionmaker[AsyncSession]
) -> None:
    created = await _create(api_client)
    _use_llm(sessionmaker, RouteChoice(route="other"), "Hello there!")

    response = await _send(api_client, created["id"], "Hi!")

    assert response.headers["content-type"].startswith("text/event-stream")
    assert _events(response) == [
        {"type": "route", "route": "other"},
        {"type": "token", "text": "Hello "},
        {"type": "token", "text": "there!"},
        {"type": "done"},
    ]


async def test_send_message_tells_the_agent_the_game_the_conversation_is_about(
    api_client: AsyncClient,
    db_session: AsyncSession,
    graph: ChatGraph,
    sessionmaker: async_sessionmaker[AsyncSession],
) -> None:
    catan = await add_game(db_session, "Catan")
    created = await _create(api_client, ROBBER, game_id=catan.id)
    llm = _use_llm(sessionmaker, RouteChoice(route="rules_question"), "Yes.")

    await _send(api_client, created["id"], ROBBER)

    assert llm.chat_calls[0].messages[-1] == SystemMessage(format_scope(catan, []))


async def test_send_message_returns_404_for_a_missing_conversation(
    api_client: AsyncClient, graph: ChatGraph, sessionmaker: async_sessionmaker[AsyncSession]
) -> None:
    llm = _use_llm(sessionmaker)

    response = await api_client.post("/api/chat/0/messages", json={"text": "Hi!"})

    assert response.status_code == 404
    assert response.json() == {"detail": "conversation 0 does not exist"}
    assert llm.calls == []


async def test_send_message_returns_422_for_a_blank_message(
    api_client: AsyncClient, graph: ChatGraph, sessionmaker: async_sessionmaker[AsyncSession]
) -> None:
    created = await _create(api_client)
    _use_llm(sessionmaker)

    response = await api_client.post(f"/api/chat/{created['id']}/messages", json={"text": " "})

    assert response.status_code == 422


async def test_set_scope_returns_the_game_and_expansions_set(
    api_client: AsyncClient, db_session: AsyncSession, graph: ChatGraph
) -> None:
    catan = await add_game(db_session, "Catan")
    seafarers = await add_game(db_session, "Seafarers", base=catan)
    created = await _create(api_client)
    scope = {"game_id": catan.id, "expansion_ids": [seafarers.id]}

    response = await api_client.patch(f"/api/chat/{created['id']}/scope", json=scope)

    assert response.status_code == 200
    assert response.json() == scope
    saved = (await api_client.get(f"/api/chat/{created['id']}")).json()
    assert (saved["game_id"], saved["expansion_ids"]) == (catan.id, [seafarers.id])


async def test_set_scope_returns_404_for_a_missing_conversation(
    api_client: AsyncClient, graph: ChatGraph
) -> None:
    response = await api_client.patch("/api/chat/0/scope", json={"game_id": None})

    assert response.status_code == 404


async def test_set_scope_returns_422_while_a_question_waits(
    api_client: AsyncClient,
    db_session: AsyncSession,
    graph: ChatGraph,
    sessionmaker: async_sessionmaker[AsyncSession],
) -> None:
    catan = await add_game(db_session, "Catan")
    created = await _create(api_client, ROBBER)
    _use_llm(sessionmaker, RouteChoice(route="rules_question"), OFFER)
    await _send(api_client, created["id"], ROBBER)

    response = await api_client.patch(
        f"/api/chat/{created['id']}/scope", json={"game_id": catan.id}
    )

    assert response.status_code == 422
    assert response.json() == {
        "detail": "the conversation is waiting on a question: answer it before changing the game"
    }


async def test_set_scope_returns_422_for_expansions_without_a_game(
    api_client: AsyncClient, graph: ChatGraph
) -> None:
    created = await _create(api_client)

    response = await api_client.patch(
        f"/api/chat/{created['id']}/scope", json={"game_id": None, "expansion_ids": [1]}
    )

    assert response.status_code == 422
    assert response.json() == {"detail": "expansions need the game they belong to"}
