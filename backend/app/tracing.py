"""LangSmith tracing: LangGraph traces each chat run and node, and the wrapped OpenAI client adds
each LLM call with its tokens and cost."""

import logging
import os
from typing import TYPE_CHECKING

from app.config import Settings

if TYPE_CHECKING:
    from openai import AsyncOpenAI

logger = logging.getLogger(__name__)


def configure_tracing(settings: Settings) -> None:
    """Turn tracing on when the settings switch it on and give a key; call it at startup, before
    anything that could be traced runs.

    LangSmith and LangGraph read their settings from environment variables, but in development
    they're in backend/.env, which only the settings read, so they're copied over.
    """
    if not settings.langsmith_tracing:
        return
    api_key = settings.langsmith_api_key.get_secret_value()
    if not api_key:
        logger.warning("LANGSMITH_TRACING is on but LANGSMITH_API_KEY isn't set; nothing is traced")
        return
    os.environ.update(
        LANGSMITH_TRACING="true",
        LANGSMITH_API_KEY=api_key,
        LANGSMITH_PROJECT=settings.langsmith_project,
    )
    logger.info("tracing to the LangSmith project %s", settings.langsmith_project)


def trace_openai(client: "AsyncOpenAI") -> "AsyncOpenAI":
    """The client, with each request traced while tracing is on; while it's off, requests go out
    as they would without it."""
    # Imported here, like the OpenAI SDK, so only code that calls OpenAI loads it.
    from langsmith.wrappers import wrap_openai

    return wrap_openai(client)
