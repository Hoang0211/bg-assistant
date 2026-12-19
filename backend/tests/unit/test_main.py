import asyncio
from types import SimpleNamespace
from typing import cast

import pytest
from fastapi import Request
from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver

from app import main
from app.api import deps
from app.api.deps import get_chat_context
from app.config import Settings, get_settings
from app.ingestion.jobs import IngestionWorker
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


class _Worker:
    """Stands in for the ingestion worker's methods: what ran, in order, and an event set once
    it's running."""

    def __init__(self, requeue_error: Exception | None) -> None:
        self.calls: list[str] = []
        self.running = asyncio.Event()
        self._requeue_error = requeue_error

    async def requeue_unfinished(self) -> None:
        self.calls.append("requeue")
        if self._requeue_error is not None:
            raise self._requeue_error

    async def run(self) -> None:
        self.calls.append("run")
        self.running.set()
        try:
            await asyncio.Event().wait()
        except asyncio.CancelledError:
            self.calls.append("cancelled")
            raise


def _run_worker(monkeypatch: pytest.MonkeyPatch, requeue_error: Exception | None) -> _Worker:
    """Turn the worker on (pytest turns it off), with its methods replaced by a _Worker's."""
    worker = _Worker(requeue_error)
    settings = get_settings().model_copy(update={"run_ingestion_worker": True})
    monkeypatch.setattr(main, "get_settings", lambda: settings)
    monkeypatch.setattr(
        IngestionWorker, "requeue_unfinished", lambda self: worker.requeue_unfinished()
    )
    monkeypatch.setattr(IngestionWorker, "run", lambda self: worker.run())
    return worker


async def test_lifespan_queues_the_unfinished_rulebooks_then_runs_the_worker_until_shutdown(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    worker = _run_worker(monkeypatch, requeue_error=None)

    async with main.app.router.lifespan_context(main.app):
        await asyncio.wait_for(worker.running.wait(), timeout=5)
        assert worker.calls == ["requeue", "run"]

    assert worker.calls == ["requeue", "run", "cancelled"]


async def test_lifespan_starts_the_worker_when_the_unfinished_rulebooks_cant_be_queued(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    worker = _run_worker(monkeypatch, requeue_error=OSError("the database is unreachable"))

    async with main.app.router.lifespan_context(main.app):
        await asyncio.wait_for(worker.running.wait(), timeout=5)

    assert worker.calls == ["requeue", "run", "cancelled"]
    assert "could not queue the unfinished rulebooks" in caplog.text
    assert "the database is unreachable" in caplog.text


async def test_lifespan_closes_the_chat_llm_provider_at_shutdown(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    llm = FakeLLMProvider([])
    monkeypatch.setattr(deps, "create_llm_provider", lambda settings: llm)

    async with main.app.router.lifespan_context(main.app):
        get_chat_context(cast(Request, SimpleNamespace(app=main.app)))
        assert not llm.closed

    assert llm.closed
