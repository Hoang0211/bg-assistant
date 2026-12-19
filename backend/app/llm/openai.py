"""The LLM provider for OpenAI's Responses API."""

import base64
import json
from collections.abc import Sequence

from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, SystemMessage, ToolMessage
from openai import AsyncOpenAI, BadRequestError, omit, pydantic_responses_function_tool
from openai.types.responses import (
    Response,
    ResponseInputContentParam,
    ResponseInputItemParam,
    ResponseInputParam,
    ToolParam,
)
from pydantic import BaseModel, ValidationError

from app.llm.base import (
    ChatReply,
    Completion,
    ContextTooLongError,
    ImagePart,
    Part,
    ReasoningEffort,
    RequestRefusedError,
    StructuredCompletion,
    TextHandler,
    Tool,
    ToolCall,
    Usage,
    WebSource,
)


def _content(parts: list[Part]) -> list[ResponseInputContentParam]:
    content: list[ResponseInputContentParam] = []
    for part in parts:
        if isinstance(part, ImagePart):
            url = "data:image/png;base64," + base64.b64encode(part.png).decode()
            content.append({"type": "input_image", "image_url": url, "detail": "high"})
        else:
            content.append({"type": "input_text", "text": part})
    return content


def _input(parts: list[Part]) -> ResponseInputParam:
    return [{"role": "user", "content": _content(parts)}]


def _usage(response: Response) -> Usage:
    usage = response.usage
    assert usage is not None  # the Responses API always reports usage on a finished response
    return Usage(
        input_tokens=usage.input_tokens,
        cached_tokens=usage.input_tokens_details.cached_tokens,
        output_tokens=usage.output_tokens,
        reasoning_tokens=usage.output_tokens_details.reasoning_tokens,
    )


def _text(message: BaseMessage) -> str:
    if not isinstance(message.content, str):
        raise TypeError(f"a message's content must be text: {message!r}")
    return message.content


def _message_items(messages: Sequence[BaseMessage]) -> list[ResponseInputItemParam]:
    """The conversation as the Responses API's input items, in the same order."""
    items: list[ResponseInputItemParam] = []
    for message in messages:
        if isinstance(message, HumanMessage):
            items.append({"role": "user", "content": _text(message)})
        elif isinstance(message, SystemMessage):
            # Our code's notes inside the conversation, such as the games a search found: the
            # developer role, so the model doesn't take them for the user's words.
            items.append({"role": "developer", "content": _text(message)})
        elif isinstance(message, AIMessage):
            if text := _text(message):
                items.append({"role": "assistant", "content": text})
            items.extend(
                {
                    "type": "function_call",
                    "call_id": call["id"] or "",
                    "name": call["name"],
                    "arguments": json.dumps(call["args"]),
                }
                for call in message.tool_calls
            )
        elif isinstance(message, ToolMessage):
            items.append(
                {
                    "type": "function_call_output",
                    "call_id": message.tool_call_id,
                    "output": _text(message),
                }
            )
        else:
            raise TypeError(f"no Responses API input for a {type(message).__name__}")
    return items


def _tool_params(tools: Sequence[Tool], web_search: bool) -> list[ToolParam]:
    params: list[ToolParam] = [
        pydantic_responses_function_tool(tool.schema, name=tool.name, description=tool.description)
        for tool in tools
    ]
    if web_search:
        params.append({"type": "web_search"})
    return params


def _tool_calls(response: Response) -> list[ToolCall]:
    """The reply's tool calls. A reply cut off at its output cap may stop inside a call's
    arguments, which then aren't JSON: that call is left out, since it can't be run."""
    calls: list[ToolCall] = []
    for item in response.output:
        if item.type != "function_call":
            continue
        try:
            arguments = json.loads(item.arguments)
        except json.JSONDecodeError:
            continue
        calls.append(ToolCall(id=item.call_id, name=item.name, arguments=arguments))
    return calls


def _web_sources(response: Response) -> list[WebSource]:
    """The pages the reply's text cites, each once, in the order first cited."""
    sources: dict[str, WebSource] = {}
    for item in response.output:
        if item.type != "message":
            continue
        for content in item.content:
            if content.type != "output_text":
                continue
            for annotation in content.annotations:
                if annotation.type == "url_citation" and annotation.url not in sources:
                    sources[annotation.url] = WebSource(annotation.title, annotation.url)
    return list(sources.values())


class OpenAIProvider:
    """Sends each request to OpenAI's Responses API through the given client."""

    def __init__(self, client: AsyncOpenAI) -> None:
        self._client = client

    async def complete(
        self,
        model: str,
        instructions: str,
        parts: list[Part],
        max_output_tokens: int,
        reasoning_effort: ReasoningEffort,
    ) -> Completion:
        try:
            response = await self._client.responses.create(
                model=model,
                instructions=instructions,
                input=_input(parts),
                reasoning={"effort": reasoning_effort},
                max_output_tokens=max_output_tokens,
            )
        except BadRequestError as error:
            raise RequestRefusedError(error.message) from error
        return Completion(
            text=response.output_text,
            complete=response.status == "completed",
            usage=_usage(response),
        )

    async def complete_structured[T: BaseModel](
        self,
        model: str,
        instructions: str,
        parts: list[Part],
        schema: type[T],
        max_output_tokens: int,
        reasoning_effort: ReasoningEffort,
    ) -> StructuredCompletion[T]:
        try:
            response = await self._client.responses.parse(
                model=model,
                instructions=instructions,
                input=_input(parts),
                reasoning={"effort": reasoning_effort},
                max_output_tokens=max_output_tokens,
                text_format=schema,
            )
        except ValidationError:
            # A reply cut off mid-object can't be parsed, and the SDK raises before handing back
            # the response, so its usage is lost; it's rare, and logged by the caller.
            return StructuredCompletion(value=None, complete=False, usage=Usage(0, 0, 0, 0))
        return StructuredCompletion(
            value=response.output_parsed,  # None for a refusal
            complete=response.status == "completed",
            usage=_usage(response),
        )

    async def chat(
        self,
        model: str,
        instructions: str,
        messages: Sequence[BaseMessage],
        tools: Sequence[Tool],
        max_output_tokens: int,
        reasoning_effort: ReasoningEffort,
        on_text: TextHandler,
        web_search: bool = False,
    ) -> ChatReply:
        tool_params = _tool_params(tools, web_search)
        response: Response | None = None
        try:
            async with self._client.responses.stream(
                model=model,
                instructions=instructions,
                input=_message_items(messages),
                tools=tool_params,
                # One tool call per reply, so the chat graph takes one step at a time; the
                # setting is only sent with tools.
                parallel_tool_calls=False if tool_params else omit,
                reasoning={"effort": reasoning_effort},
                max_output_tokens=max_output_tokens,
            ) as stream:
                async for event in stream:
                    if event.type == "response.output_text.delta":
                        on_text(event.delta)
                    # The last event carries the whole response. The SDK's get_final_response()
                    # only knows response.completed, and raises for a reply cut off at its cap.
                    elif event.type == "response.completed" or event.type == "response.incomplete":
                        response = event.response
        except BadRequestError as error:
            if error.code == "context_length_exceeded":
                raise ContextTooLongError(str(error)) from error
            raise
        if response is None:
            raise RuntimeError(f"the {model} reply's stream ended without its response")
        return ChatReply(
            text=response.output_text,
            complete=response.status == "completed",
            usage=_usage(response),
            tool_calls=_tool_calls(response),
            web_sources=_web_sources(response),
        )

    async def aclose(self) -> None:
        # Left open, the client's connections are closed by the garbage collector after the event
        # loop has stopped, which prints "Event loop is closed" errors on Windows.
        await self._client.close()
