import json
import logging
import os
from typing import Any

import httpx2
import pytest
from langsmith import Client, tracing_context
from openai import AsyncOpenAI
from pydantic import SecretStr

from app.config import Settings
from app.llm.openai import OpenAIProvider
from app.tracing import configure_tracing, trace_openai

# A finished reply as the Responses API sends it, with its usage.
RESPONSE: dict[str, Any] = {
    "id": "resp_1",
    "object": "response",
    "created_at": 0,
    "model": "gpt-test",
    "status": "completed",
    "output": [
        {
            "type": "message",
            "id": "msg_1",
            "role": "assistant",
            "status": "completed",
            "content": [{"type": "output_text", "text": "Only on your turn.", "annotations": []}],
        }
    ],
    "parallel_tool_calls": False,
    "tool_choice": "auto",
    "tools": [],
    "usage": {
        "input_tokens": 3000,
        "input_tokens_details": {"cached_tokens": 1000},
        "output_tokens": 700,
        "output_tokens_details": {"reasoning_tokens": 40},
        "total_tokens": 3700,
    },
}


def _streamed_reply(request: httpx2.Request) -> httpx2.Response:
    """The API's answer to a streamed request: the response's created and completed events."""
    events = [
        {"type": "response.created", "sequence_number": 0, "response": RESPONSE},
        {"type": "response.completed", "sequence_number": 1, "response": RESPONSE},
    ]
    body = "".join(f"event: {event['type']}\ndata: {json.dumps(event)}\n\n" for event in events)
    return httpx2.Response(200, text=body, headers={"content-type": "text/event-stream"})


class _RecordingClient(Client):
    """A LangSmith client that keeps the runs it's given instead of sending them: each run's type
    when it starts, and its outputs when it ends."""

    def __init__(self) -> None:
        super().__init__(api_key="ls-test", api_url="http://127.0.0.1:9", auto_batch_tracing=False)
        self.started: list[str] = []
        self.outputs: list[dict[str, Any]] = []

    def create_run(self, name: str, inputs: dict[str, Any], run_type: str, **kwargs: Any) -> None:
        self.started.append(run_type)

    def update_run(self, run_id: Any, **kwargs: Any) -> None:
        self.outputs.append(kwargs["outputs"])


def _ignore(text: str) -> None:
    """A text handler for a reply whose streamed text the test doesn't check."""


@pytest.fixture
def environ(monkeypatch: pytest.MonkeyPatch) -> dict[str, str]:
    """An empty stand-in for the environment variables, so a test can't change the real ones."""
    variables: dict[str, str] = {}
    monkeypatch.setattr(os, "environ", variables)
    return variables


def _langsmith_variables(environ: dict[str, str]) -> dict[str, str]:
    # pytest adds its own variable for the running test.
    return {name: value for name, value in environ.items() if name.startswith("LANGSMITH_")}


def test_configure_tracing_gives_langsmith_the_switch_key_and_project(
    environ: dict[str, str],
) -> None:
    settings = Settings(
        langsmith_tracing=True, langsmith_api_key=SecretStr("ls-key"), langsmith_project="bg-test"
    )

    configure_tracing(settings)

    assert _langsmith_variables(environ) == {
        "LANGSMITH_TRACING": "true",
        "LANGSMITH_API_KEY": "ls-key",
        "LANGSMITH_PROJECT": "bg-test",
    }


@pytest.mark.parametrize(
    ("tracing", "api_key"), [(False, "ls-key"), (True, "")], ids=["switched off", "no key"]
)
def test_configure_tracing_leaves_tracing_off(
    environ: dict[str, str], tracing: bool, api_key: str
) -> None:
    configure_tracing(Settings(langsmith_tracing=tracing, langsmith_api_key=SecretStr(api_key)))

    assert _langsmith_variables(environ) == {}


def test_configure_tracing_warns_when_switched_on_without_a_key(
    environ: dict[str, str], caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level(logging.WARNING, logger="app.tracing"):
        configure_tracing(Settings(langsmith_tracing=True, langsmith_api_key=SecretStr("")))

    assert "LANGSMITH_API_KEY isn't set" in caplog.text


async def test_trace_openai_records_a_streamed_chat_reply_with_its_usage() -> None:
    transport = httpx2.MockTransport(_streamed_reply)
    client = AsyncOpenAI(api_key="sk-test", http_client=httpx2.AsyncClient(transport=transport))
    langsmith = _RecordingClient()

    with tracing_context(enabled=True, client=langsmith):
        provider = OpenAIProvider(trace_openai(client))
        reply = await provider.chat("gpt-test", "", [], [], 1500, "low", _ignore)

    assert reply.text == "Only on your turn."
    assert langsmith.started == ["llm"]
    [outputs] = langsmith.outputs
    assert outputs["usage_metadata"] == {
        "input_tokens": 3000,
        "output_tokens": 700,
        "total_tokens": 3700,
        "input_token_details": {"cache_read": 1000},
        "output_token_details": {"reasoning": 40},
    }
