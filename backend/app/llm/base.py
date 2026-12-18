"""What every LLM provider takes and returns; this module imports no SDK."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any, Literal, Protocol

from pydantic import BaseModel

if TYPE_CHECKING:
    # Only for the annotations: config.py imports ReasoningEffort from here, and LangChain's
    # message types take most of a second to import.
    from langchain_core.messages import BaseMessage

    from app.config import Settings

ReasoningEffort = Literal["none", "low", "medium", "high"]


@dataclass(frozen=True)
class ImagePart:
    png: bytes


# A request's content, in the order the model reads it.
Part = str | ImagePart


@dataclass(frozen=True)
class Usage:
    input_tokens: int
    cached_tokens: int
    output_tokens: int
    reasoning_tokens: int


@dataclass(frozen=True)
class Completion:
    text: str
    complete: bool  # False when the output-token cap cut the answer off
    usage: Usage


@dataclass(frozen=True)
class StructuredCompletion[T: BaseModel]:
    value: T | None  # None when the reply was cut off or refused, so it has no object to give
    complete: bool
    usage: Usage


@dataclass(frozen=True)
class Tool:
    """A function the model may call; its description tells the model when to call it."""

    name: str
    description: str
    schema: type[BaseModel]  # the arguments; the API makes every call match it (strict mode)


@dataclass(frozen=True)
class ToolCall:
    id: str  # the tool's result is sent back with this id
    name: str
    arguments: dict[str, Any]


@dataclass(frozen=True)
class WebSource:
    title: str
    url: str


@dataclass(frozen=True)
class ChatReply:
    """One model turn in a conversation: text, tool calls, or both."""

    text: str
    complete: bool  # False when the output-token cap cut the reply off
    usage: Usage
    tool_calls: list[ToolCall] = field(default_factory=list)
    web_sources: list[WebSource] = field(default_factory=list)  # the pages a web search cited


# Called with each piece of a reply's text as it arrives.
TextHandler = Callable[[str], None]


class RequestRefusedError(Exception):
    """The API refused a request as it was sent (for a page, its image), so sending it again
    gets the same answer."""


class ContextTooLongError(Exception):
    """The conversation no longer fits in the model's context window, so every reply to it fails;
    the history is never trimmed, so only a new conversation helps."""


class LLMProvider(Protocol):
    async def complete(
        self,
        model: str,
        instructions: str,
        parts: list[Part],
        max_output_tokens: int,
        reasoning_effort: ReasoningEffort,
    ) -> Completion: ...

    async def complete_structured[T: BaseModel](
        self,
        model: str,
        instructions: str,
        parts: list[Part],
        schema: type[T],
        max_output_tokens: int,
        reasoning_effort: ReasoningEffort,
    ) -> StructuredCompletion[T]:
        """A reply that the API guarantees matches the schema (OpenAI's structured outputs)."""
        ...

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
        """The model's next turn in the conversation, with its text streamed to `on_text`.

        With `web_search`, the model may search the web, and the reply lists the pages it cited.
        """
        ...

    async def aclose(self) -> None:
        """Close the provider's connections; call it once the provider is no longer needed."""
        ...


def create_llm_provider(settings: Settings) -> LLMProvider:
    """The provider the settings choose: OpenAI, or the scripted fake one, which tests always get
    (see app/llm/scripted.py)."""
    if settings.llm_provider == "fake":
        from app.llm.scripted import ScriptedLLMProvider

        return ScriptedLLMProvider()

    api_key = settings.openai_api_key.get_secret_value()
    if not api_key:
        raise RuntimeError("OPENAI_API_KEY isn't set; add it to backend/.env")
    # Imported here so only code that calls OpenAI loads its SDK.
    from openai import AsyncOpenAI

    from app.llm.openai import OpenAIProvider
    from app.tracing import trace_openai

    client = AsyncOpenAI(
        api_key=api_key,
        max_retries=settings.llm_max_retries,
        timeout=settings.llm_timeout_seconds,
    )
    return OpenAIProvider(trace_openai(client))
