from types import SimpleNamespace
from typing import cast

import pytest
from fastapi import Request
from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver

from app import main
from app.api import deps
from app.api.deps import get_chat_context
from app.config import Settings, get_settings
from app.ingestion.parsers import LlmParser
from app.llm.fake import FakeLLMProvider


async def test_lifespan_configures_tracing_from_the_settings(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    configured: list[Settings] = []
    monkeypatch.setattr(main, "configure_tracing", configured.append)

    async with main.app.router.lifespan_context(main.app):
        assert configured == [get_settings()]


async def test_lifespan_builds_the_chat_graph_on_a_pool_it_closes_at_shutdown() -> None:
    async with main.app.router.lifespan_context(main.app):
        pool = main.app.state.checkpoint_pool
        checkpointer = main.app.state.graph.checkpointer
        connections = pool.get_stats()["pool_size"]

    assert isinstance(checkpointer, AsyncPostgresSaver)
    assert checkpointer.conn is pool
    # Starting the app connected to nothing: the pool connects when a chat needs it.
    assert connections == 0
    assert pool.closed


async def test_lifespan_closes_the_parsers_provider_at_shutdown(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    llm = FakeLLMProvider([])

    def parser(settings: Settings) -> LlmParser:
        return LlmParser(settings, llm)

    monkeypatch.setattr(main, "LlmParser", parser)

    async with main.app.router.lifespan_context(main.app):
        assert not llm.closed

    assert llm.closed


async def test_lifespan_closes_the_chat_llm_provider_at_shutdown(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    llm = FakeLLMProvider([])
    monkeypatch.setattr(deps, "create_llm_provider", lambda settings: llm)

    async with main.app.router.lifespan_context(main.app):
        get_chat_context(cast(Request, SimpleNamespace(app=main.app)))
        assert not llm.closed

    assert llm.closed
