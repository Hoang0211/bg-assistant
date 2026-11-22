import pytest

from app import main
from app.config import Settings
from app.ingestion.parsers import LlmParser
from app.llm.fake import FakeLLMProvider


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
