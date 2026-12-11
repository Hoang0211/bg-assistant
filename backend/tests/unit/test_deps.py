from types import SimpleNamespace
from typing import cast

from fastapi import Request

from app import main
from app.api.deps import get_chat_context, get_chat_graph
from app.llm.scripted import ScriptedLLMProvider

REQUEST = cast(Request, SimpleNamespace(app=main.app))


async def test_get_chat_graph_returns_the_graph_the_app_built() -> None:
    async with main.app.router.lifespan_context(main.app):
        assert get_chat_graph(REQUEST) is main.app.state.graph


async def test_get_chat_context_creates_it_on_the_first_chat_and_reuses_it() -> None:
    async with main.app.router.lifespan_context(main.app):
        created = main.app.state.chat_context

        first = get_chat_context(REQUEST)
        second = get_chat_context(REQUEST)

    assert created is None
    assert second is first
    # Tests always get the fake provider.
    assert isinstance(first.llm, ScriptedLLMProvider)
    assert first.sessionmaker is main.app.state.sessionmaker
    assert first.embedder is main.app.state.embedder
