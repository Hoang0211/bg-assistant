from types import SimpleNamespace
from typing import cast

import pytest
from fastapi import Request

from app import main
from app.api.deps import get_chat_context, get_chat_graph
from app.config import get_settings
from app.llm.scripted import ScriptedLLMProvider
from app.retrieval.reranker import LazyReranker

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
    assert first.reranker is main.app.state.reranker


async def test_get_chat_context_gives_the_chat_the_apps_reranker_when_reranking_is_on(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("RERANK", "true")
    get_settings.cache_clear()
    try:
        async with main.app.router.lifespan_context(main.app):
            context = get_chat_context(REQUEST)

            assert isinstance(main.app.state.reranker, LazyReranker)
            assert context.reranker is main.app.state.reranker
    finally:
        get_settings.cache_clear()
