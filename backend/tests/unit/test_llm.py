import json
from collections.abc import AsyncIterator
from types import SimpleNamespace
from typing import Any, cast

import httpx2
import pytest
from langchain_core.messages import (
    AIMessage,
    BaseMessage,
    HumanMessage,
    RemoveMessage,
    SystemMessage,
    ToolMessage,
)
from openai import AsyncOpenAI, BadRequestError, omit
from pydantic import BaseModel, SecretStr, ValidationError

from app import tracing
from app.config import Settings
from app.llm.base import (
    ChatReply,
    Completion,
    ContextTooLongError,
    ImagePart,
    Part,
    StructuredCompletion,
    Tool,
    ToolCall,
    Usage,
    WebSource,
    create_llm_provider,
)
from app.llm.fake import FAKE_PAGE, Call, ChatCall, FakeLLMProvider
from app.llm.openai import OpenAIProvider


class _Reply(BaseModel):
    answer: str


class _SearchRules(BaseModel):
    query: str


SEARCH_TOOL = Tool("search_rules", "Search the rulebook.", _SearchRules)


class _StubStream:
    """Stands in for the SDK's response stream: yields the events, then the response in the event
    that ends the stream, as the API sends it (response.completed, or response.incomplete for a
    reply cut off)."""

    def __init__(self, events: list[SimpleNamespace], response: SimpleNamespace) -> None:
        self._events = events
        self._response = response

    async def __aenter__(self) -> "_StubStream":
        return self

    async def __aexit__(self, *exc_info: object) -> None:
        return None

    async def __aiter__(self) -> AsyncIterator[SimpleNamespace]:
        for event in self._events:
            yield event
        yield SimpleNamespace(type=f"response.{self._response.status}", response=self._response)


class _StubResponses:
    """Stands in for the OpenAI client's responses: records each request, returns one response.

    With `error`, a structured or streamed request raises it instead, as the SDK does for a reply
    cut off mid-object or a request the API rejects. A streamed request yields the `events` first.
    """

    def __init__(
        self,
        response: SimpleNamespace,
        error: Exception | None = None,
        events: list[SimpleNamespace] | None = None,
    ) -> None:
        self.response = response
        self.error = error
        self.events = events or []
        self.requests: list[dict[str, Any]] = []

    async def create(self, **request: Any) -> SimpleNamespace:
        self.requests.append(request)
        return self.response

    async def parse(self, **request: Any) -> SimpleNamespace:
        self.requests.append(request)
        if self.error is not None:
            raise self.error
        return self.response

    def stream(self, **request: Any) -> _StubStream:
        self.requests.append(request)
        if self.error is not None:
            raise self.error
        return _StubStream(self.events, self.response)


def _response(
    text: str,
    status: str,
    parsed: BaseModel | None = None,
    output: list[SimpleNamespace] | None = None,
) -> SimpleNamespace:
    return SimpleNamespace(
        output_text=text,
        output_parsed=parsed,
        output=output or [],
        status=status,
        usage=SimpleNamespace(
            input_tokens=3000,
            input_tokens_details=SimpleNamespace(cached_tokens=1000),
            output_tokens=700,
            output_tokens_details=SimpleNamespace(reasoning_tokens=40),
        ),
    )


def _openai_provider(
    response: SimpleNamespace,
    error: Exception | None = None,
    events: list[SimpleNamespace] | None = None,
) -> tuple[OpenAIProvider, _StubResponses]:
    responses = _StubResponses(response, error, events)
    return OpenAIProvider(cast(AsyncOpenAI, SimpleNamespace(responses=responses))), responses


def _citation(url: str) -> SimpleNamespace:
    return SimpleNamespace(type="url_citation", url=url, title=f"Page at {url}")


def _ignore(text: str) -> None:
    """A text handler for calls whose streamed text the test doesn't check."""


def _bad_request(code: str) -> BadRequestError:
    """The SDK's error for a request the API rejects with a 400 and this error code."""
    request = httpx2.Request("POST", "https://api.openai.com/v1/responses")
    return BadRequestError(
        "rejected", response=httpx2.Response(400, request=request), body={"code": code}
    )


async def test_create_llm_provider_returns_the_fake_one_writing_its_page_when_set() -> None:
    provider = create_llm_provider(Settings(llm_provider="fake"))

    assert isinstance(provider, FakeLLMProvider)
    completion = await provider.complete("model", "Copy the page.", [], 100, "low")
    assert completion.text == FAKE_PAGE


def test_create_llm_provider_returns_openai_with_a_key() -> None:
    settings = Settings(llm_provider="openai", openai_api_key=SecretStr("sk-test"))

    assert isinstance(create_llm_provider(settings), OpenAIProvider)


def test_create_llm_provider_gives_the_openai_client_the_timeout_and_retries() -> None:
    settings = Settings(
        llm_provider="openai",
        openai_api_key=SecretStr("sk-test"),
        llm_timeout_seconds=30,
        llm_max_retries=5,
    )

    provider = create_llm_provider(settings)

    assert isinstance(provider, OpenAIProvider)
    assert (provider._client.max_retries, provider._client.timeout) == (5, 30)


def test_create_llm_provider_traces_the_openai_client(monkeypatch: pytest.MonkeyPatch) -> None:
    traced: list[AsyncOpenAI] = []

    def trace(client: AsyncOpenAI) -> AsyncOpenAI:
        traced.append(client)
        return client

    monkeypatch.setattr(tracing, "trace_openai", trace)
    settings = Settings(llm_provider="openai", openai_api_key=SecretStr("sk-test"))

    provider = create_llm_provider(settings)

    assert isinstance(provider, OpenAIProvider)
    assert traced == [provider._client]


def test_create_llm_provider_refuses_openai_without_a_key() -> None:
    settings = Settings(llm_provider="openai", openai_api_key=SecretStr(""))

    with pytest.raises(RuntimeError, match="OPENAI_API_KEY"):
        create_llm_provider(settings)


async def test_fake_llm_provider_returns_the_replies_in_order_and_records_each_call() -> None:
    provider = FakeLLMProvider(["first", "second"])
    image = ImagePart(b"png")

    first = await provider.complete("model", "Copy the page.", [image, "Page 1."], 100, "low")
    second = await provider.complete("model", "Copy the page.", ["Page 2."], 100, "low")

    assert [first.text, second.text] == ["first", "second"]
    assert provider.calls == [
        Call("model", "Copy the page.", [image, "Page 1."], 100, "low"),
        Call("model", "Copy the page.", ["Page 2."], 100, "low"),
    ]


async def test_fake_llm_provider_returns_a_scripted_completion_as_it_is() -> None:
    cut_off = Completion("# Setup", complete=False, usage=Usage(3000, 0, 4000, 0))

    assert await FakeLLMProvider([cut_off]).complete("model", "", [], 4000, "low") == cut_off


async def test_fake_llm_provider_raises_when_no_reply_is_left() -> None:
    with pytest.raises(RuntimeError, match="no scripted reply"):
        await FakeLLMProvider([]).complete("model", "", [], 100, "low")


async def test_fake_llm_provider_completes_with_its_fallback_once_the_replies_run_out() -> None:
    provider = FakeLLMProvider(["first"], fallback_text="page")

    replies = [(await provider.complete("model", "", [], 100, "low")).text for _ in range(3)]

    assert replies == ["first", "page", "page"]
    assert len(provider.calls) == 3


async def test_fake_llm_provider_has_no_fallback_for_a_structured_reply() -> None:
    provider = FakeLLMProvider([], fallback_text="page")

    with pytest.raises(RuntimeError, match="no scripted reply"):
        await provider.complete_structured("model", "", [], _Reply, 100, "low")


async def test_fake_llm_provider_raises_a_scripted_error() -> None:
    llm = FakeLLMProvider([ContextTooLongError("too long")])

    with pytest.raises(ContextTooLongError):
        await llm.chat("model", "", [], [], 100, "low", _ignore)


async def test_fake_llm_provider_refuses_an_object_as_a_text_reply() -> None:
    with pytest.raises(TypeError, match="isn't text"):
        await FakeLLMProvider([_Reply(answer="5")]).complete("model", "", [], 100, "low")


async def test_fake_llm_provider_returns_a_scripted_object_and_records_its_schema() -> None:
    provider = FakeLLMProvider([_Reply(answer="5")])

    completion = await provider.complete_structured("model", "Grade.", ["Q"], _Reply, 50, "none")

    assert completion == StructuredCompletion(_Reply(answer="5"), True, Usage(0, 0, 0, 0))
    assert provider.calls == [Call("model", "Grade.", ["Q"], 50, "none", _Reply)]


async def test_fake_llm_provider_returns_a_scripted_structured_completion_as_it_is() -> None:
    cut_off = StructuredCompletion[_Reply](None, complete=False, usage=Usage(40, 0, 50, 50))

    provider = FakeLLMProvider([cut_off])

    assert await provider.complete_structured("model", "", [], _Reply, 50, "low") == cut_off


async def test_fake_llm_provider_refuses_a_reply_of_another_schema() -> None:
    with pytest.raises(TypeError, match="isn't a _Reply"):
        await FakeLLMProvider(["5"]).complete_structured("model", "", [], _Reply, 50, "low")


async def test_fake_llm_provider_chat_streams_the_text_by_word_and_records_the_call() -> None:
    provider = FakeLLMProvider(["Roll two dice.\n\nThen trade."])
    messages: list[BaseMessage] = [HumanMessage("How do I start?")]
    pieces: list[str] = []

    reply = await provider.chat(
        "model", "Answer.", messages, [SEARCH_TOOL], 1500, "low", pieces.append, web_search=True
    )

    assert pieces == ["Roll ", "two ", "dice.\n\n", "Then ", "trade."]
    assert reply == ChatReply("Roll two dice.\n\nThen trade.", True, Usage(0, 0, 0, 0))
    assert provider.chat_calls == [
        ChatCall("model", "Answer.", messages, [SEARCH_TOOL], 1500, "low", web_search=True)
    ]
    assert provider.calls == []


async def test_fake_llm_provider_chat_returns_a_scripted_chat_reply_as_it_is() -> None:
    scripted = ChatReply(
        "Let me look.",
        complete=True,
        usage=Usage(10, 0, 5, 0),
        tool_calls=[ToolCall("call_1", "search_rules", {"query": "trade"})],
    )
    pieces: list[str] = []

    reply = await FakeLLMProvider([scripted]).chat("model", "", [], [], 1500, "low", pieces.append)

    assert reply == scripted
    assert pieces == ["Let ", "me ", "look."]


async def test_fake_llm_provider_chat_refuses_another_kind_of_reply() -> None:
    with pytest.raises(TypeError, match="isn't text or a ChatReply"):
        await FakeLLMProvider([_Reply(answer="5")]).chat("model", "", [], [], 1500, "low", _ignore)


async def test_openai_provider_sends_the_parts_in_order_with_the_limits() -> None:
    provider, responses = _openai_provider(_response("# Setup", "completed"))
    parts: list[Part] = ["Before.", ImagePart(b"png"), "After."]

    await provider.complete("gpt-test", "Copy the page.", parts, 4000, "low")

    assert responses.requests == [
        {
            "model": "gpt-test",
            "instructions": "Copy the page.",
            "input": [
                {
                    "role": "user",
                    "content": [
                        {"type": "input_text", "text": "Before."},
                        {
                            "type": "input_image",
                            "image_url": "data:image/png;base64,cG5n",  # b"png" in base64
                            "detail": "high",
                        },
                        {"type": "input_text", "text": "After."},
                    ],
                }
            ],
            "reasoning": {"effort": "low"},
            "max_output_tokens": 4000,
        }
    ]


@pytest.mark.parametrize(("status", "complete"), [("completed", True), ("incomplete", False)])
async def test_openai_provider_returns_the_text_status_and_usage(
    status: str, complete: bool
) -> None:
    provider, _ = _openai_provider(_response("# Setup", status))

    completion = await provider.complete("gpt-test", "", [], 4000, "low")

    assert completion == Completion("# Setup", complete, Usage(3000, 1000, 700, 40))


async def test_openai_provider_asks_for_a_structured_reply_in_the_schema() -> None:
    provider, responses = _openai_provider(_response("", "completed", _Reply(answer="5")))

    await provider.complete_structured("gpt-test", "Grade.", ["Q"], _Reply, 800, "low")

    assert responses.requests == [
        {
            "model": "gpt-test",
            "instructions": "Grade.",
            "input": [{"role": "user", "content": [{"type": "input_text", "text": "Q"}]}],
            "reasoning": {"effort": "low"},
            "max_output_tokens": 800,
            "text_format": _Reply,
        }
    ]


@pytest.mark.parametrize("parsed", [_Reply(answer="5"), None], ids=["parsed", "refused"])
async def test_openai_provider_returns_the_parsed_object_and_usage(parsed: _Reply | None) -> None:
    provider, _ = _openai_provider(_response("", "completed", parsed))

    completion = await provider.complete_structured("gpt-test", "", [], _Reply, 800, "low")

    assert completion == StructuredCompletion(parsed, True, Usage(3000, 1000, 700, 40))


async def test_openai_provider_returns_no_object_for_a_reply_cut_off_mid_object() -> None:
    with pytest.raises(ValidationError) as cut_off:
        _Reply.model_validate_json('{"answer": "5')
    provider, _ = _openai_provider(_response("", "incomplete"), cut_off.value)

    completion = await provider.complete_structured("gpt-test", "", [], _Reply, 800, "low")

    assert completion == StructuredCompletion(None, False, Usage(0, 0, 0, 0))


async def test_openai_provider_chat_sends_the_conversation_as_input_items_in_order() -> None:
    provider, responses = _openai_provider(_response("", "completed"))
    messages: list[BaseMessage] = [
        HumanMessage("Can I trade on another player's turn?"),
        AIMessage(
            "Let me check.",
            tool_calls=[{"id": "call_1", "name": "search_rules", "args": {"query": "trade"}}],
        ),
        ToolMessage("[Catan › Trade, p. 6] Only on your turn.", tool_call_id="call_1"),
        AIMessage("No, only on your own turn [p. 6]."),
        HumanMessage("And with the bank?"),
        SystemMessage("The games found: Catan."),
    ]

    await provider.chat("gpt-test", "Answer from the rulebook.", messages, [], 1500, "low", _ignore)

    [request] = responses.requests
    assert request["input"] == [
        {"role": "user", "content": "Can I trade on another player's turn?"},
        {"role": "assistant", "content": "Let me check."},
        {
            "type": "function_call",
            "call_id": "call_1",
            "name": "search_rules",
            "arguments": '{"query": "trade"}',
        },
        {
            "type": "function_call_output",
            "call_id": "call_1",
            "output": "[Catan › Trade, p. 6] Only on your turn.",
        },
        {"role": "assistant", "content": "No, only on your own turn [p. 6]."},
        {"role": "user", "content": "And with the bank?"},
        {"role": "developer", "content": "The games found: Catan."},
    ]
    assert (request["model"], request["instructions"]) == ("gpt-test", "Answer from the rulebook.")
    assert (request["reasoning"], request["max_output_tokens"]) == ({"effort": "low"}, 1500)


async def test_openai_provider_chat_sends_a_tool_call_without_text_as_the_call_alone() -> None:
    provider, responses = _openai_provider(_response("", "completed"))
    call = AIMessage("", tool_calls=[{"id": "call_1", "name": "search_rules", "args": {}}])

    await provider.chat("gpt-test", "", [call], [], 1500, "low", _ignore)

    assert [item.get("type") for item in responses.requests[0]["input"]] == ["function_call"]


@pytest.mark.parametrize(
    ("message", "error"),
    [
        (RemoveMessage(id="msg_1"), "no Responses API input for a RemoveMessage"),
        (HumanMessage([{"type": "text", "text": "Hi"}]), "content must be text"),
    ],
    ids=["other message type", "content blocks"],
)
async def test_openai_provider_chat_refuses_a_message_it_cannot_send(
    message: BaseMessage, error: str
) -> None:
    provider, _ = _openai_provider(_response("", "completed"))

    with pytest.raises(TypeError, match=error):
        await provider.chat("gpt-test", "", [message], [], 1500, "low", _ignore)


async def test_openai_provider_chat_sends_each_tool_with_a_strict_schema() -> None:
    provider, responses = _openai_provider(_response("", "completed"))

    await provider.chat("gpt-test", "", [], [SEARCH_TOOL], 1500, "low", _ignore)

    assert responses.requests[0]["tools"] == [
        {
            "type": "function",
            "name": "search_rules",
            "description": "Search the rulebook.",
            "strict": True,
            "parameters": {
                "type": "object",
                "title": "_SearchRules",
                "properties": {"query": {"title": "Query", "type": "string"}},
                "required": ["query"],
                "additionalProperties": False,
            },
        }
    ]


@pytest.mark.parametrize(
    ("web_search", "tool_types"), [(True, ["function", "web_search"]), (False, ["function"])]
)
async def test_openai_provider_chat_adds_the_web_search_tool_only_when_asked(
    web_search: bool, tool_types: list[str]
) -> None:
    provider, responses = _openai_provider(_response("", "completed"))

    await provider.chat("gpt-test", "", [], [SEARCH_TOOL], 1500, "low", _ignore, web_search)

    assert [tool["type"] for tool in responses.requests[0]["tools"]] == tool_types


@pytest.mark.parametrize(
    ("tools", "web_search", "parallel"),
    [([SEARCH_TOOL], False, False), ([], True, False), ([], False, omit)],
    ids=["a function", "web search only", "no tools"],
)
async def test_openai_provider_chat_asks_for_one_tool_call_at_a_time_only_with_tools(
    tools: list[Tool], web_search: bool, parallel: object
) -> None:
    provider, responses = _openai_provider(_response("", "completed"))

    await provider.chat("gpt-test", "", [], tools, 1500, "low", _ignore, web_search)

    assert responses.requests[0]["parallel_tool_calls"] is parallel


async def test_openai_provider_chat_streams_each_text_delta() -> None:
    events = [
        SimpleNamespace(type="response.created"),
        SimpleNamespace(type="response.output_text.delta", delta="Only on "),
        SimpleNamespace(type="response.function_call_arguments.delta", delta='{"query'),
        SimpleNamespace(type="response.output_text.delta", delta="your turn."),
    ]
    provider, _ = _openai_provider(_response("Only on your turn.", "completed"), events=events)
    pieces: list[str] = []

    await provider.chat("gpt-test", "", [], [], 1500, "low", pieces.append)

    assert pieces == ["Only on ", "your turn."]


@pytest.mark.parametrize(("status", "complete"), [("completed", True), ("incomplete", False)])
async def test_openai_provider_chat_returns_the_text_tool_calls_sources_and_usage(
    status: str, complete: bool
) -> None:
    output = [
        SimpleNamespace(type="reasoning"),
        SimpleNamespace(
            type="message",
            content=[
                SimpleNamespace(
                    type="output_text",
                    annotations=[_citation("https://a.example"), _citation("https://b.example")],
                ),
                SimpleNamespace(type="refusal"),
                SimpleNamespace(type="output_text", annotations=[_citation("https://a.example")]),
            ],
        ),
        SimpleNamespace(
            type="function_call",
            call_id="call_1",
            name="search_rules",
            arguments='{"query": "trade"}',
        ),
    ]
    provider, _ = _openai_provider(_response("Let me check.", status, output=output))

    reply = await provider.chat("gpt-test", "", [], [SEARCH_TOOL], 1500, "low", _ignore)

    assert reply == ChatReply(
        "Let me check.",
        complete,
        Usage(3000, 1000, 700, 40),
        tool_calls=[ToolCall("call_1", "search_rules", {"query": "trade"})],
        web_sources=[
            WebSource("Page at https://a.example", "https://a.example"),
            WebSource("Page at https://b.example", "https://b.example"),
        ],
    )


def _cut_off_stream(request: httpx2.Request) -> httpx2.Response:
    """The API's events for a reply that reached its output cap inside a tool call's arguments,
    which then aren't JSON: the reply ends with response.incomplete, not response.completed."""
    message = {
        "type": "message",
        "id": "msg_1",
        "role": "assistant",
        "status": "completed",
        "content": [{"type": "output_text", "text": "Let me check.", "annotations": []}],
    }
    call = {
        "type": "function_call",
        "id": "fc_1",
        "call_id": "call_1",
        "name": "search_rules",
        "arguments": "",
        "status": "in_progress",
    }
    response = {
        "id": "resp_1",
        "object": "response",
        "created_at": 0,
        "model": "gpt-test",
        "status": "in_progress",
        "output": [],
        "parallel_tool_calls": False,
        "tool_choice": "auto",
        "tools": [],
    }
    incomplete = {
        **response,
        "status": "incomplete",
        "incomplete_details": {"reason": "max_output_tokens"},
        "output": [message, {**call, "arguments": '{"query": "tra', "status": "incomplete"}],
        "usage": {
            "input_tokens": 3000,
            "input_tokens_details": {"cached_tokens": 1000},
            "output_tokens": 1500,
            "output_tokens_details": {"reasoning_tokens": 40},
            "total_tokens": 4500,
        },
    }
    events: list[dict[str, Any]] = [
        {"type": "response.created", "response": response},
        {
            "type": "response.output_item.added",
            "output_index": 0,
            "item": {**message, "content": []},
        },
        {
            "type": "response.content_part.added",
            "item_id": "msg_1",
            "output_index": 0,
            "content_index": 0,
            "part": {"type": "output_text", "text": "", "annotations": []},
        },
        {
            "type": "response.output_text.delta",
            "item_id": "msg_1",
            "output_index": 0,
            "content_index": 0,
            "delta": "Let me check.",
            "logprobs": [],
        },
        {"type": "response.output_item.done", "output_index": 0, "item": message},
        {"type": "response.output_item.added", "output_index": 1, "item": call},
        {
            "type": "response.function_call_arguments.delta",
            "item_id": "fc_1",
            "output_index": 1,
            "delta": '{"query": "tra',
        },
        {"type": "response.incomplete", "response": incomplete},
    ]
    body = "".join(
        f"event: {event['type']}\ndata: {json.dumps({**event, 'sequence_number': number})}\n\n"
        for number, event in enumerate(events)
    )
    return httpx2.Response(200, text=body, headers={"content-type": "text/event-stream"})


async def test_openai_provider_chat_returns_a_cut_off_reply_without_its_unfinished_call() -> None:
    # The SDK's own stream, so the test sees what it really gives for a reply cut off.
    transport = httpx2.MockTransport(_cut_off_stream)
    client = AsyncOpenAI(api_key="sk-test", http_client=httpx2.AsyncClient(transport=transport))
    pieces: list[str] = []

    reply = await OpenAIProvider(client).chat(
        "gpt-test", "", [], [SEARCH_TOOL], 1500, "low", pieces.append
    )

    assert reply == ChatReply("Let me check.", False, Usage(3000, 1000, 1500, 40))
    assert pieces == ["Let me check."]


async def test_openai_provider_chat_raises_when_the_stream_ends_without_a_reply() -> None:
    # A reply the API failed to write ends with response.failed, with no response to return.
    provider, _ = _openai_provider(_response("", "failed"))

    with pytest.raises(RuntimeError, match="the gpt-test reply's stream ended without"):
        await provider.chat("gpt-test", "", [], [], 1500, "low", _ignore)


async def test_openai_provider_chat_raises_context_too_long_past_the_models_window() -> None:
    too_long = _bad_request("context_length_exceeded")
    provider, _ = _openai_provider(_response("", "completed"), too_long)

    with pytest.raises(ContextTooLongError):
        await provider.chat("gpt-test", "", [], [], 1500, "low", _ignore)


async def test_openai_provider_chat_raises_any_other_rejection_as_it_is() -> None:
    rejected = _bad_request("invalid_value")
    provider, _ = _openai_provider(_response("", "completed"), rejected)

    with pytest.raises(BadRequestError) as raised:
        await provider.chat("gpt-test", "", [], [], 1500, "low", _ignore)

    assert raised.value is rejected


async def test_openai_provider_aclose_closes_its_client() -> None:
    closed: list[bool] = []

    async def close() -> None:
        closed.append(True)

    provider = OpenAIProvider(cast(AsyncOpenAI, SimpleNamespace(close=close)))

    await provider.aclose()

    assert closed == [True]
