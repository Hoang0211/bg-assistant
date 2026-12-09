"""An LLM provider for tests: scripted replies, no API key, no network."""

import re
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any, cast

from langchain_core.messages import BaseMessage
from pydantic import BaseModel

from app.llm.base import (
    ChatReply,
    Completion,
    Part,
    ReasoningEffort,
    StructuredCompletion,
    TextHandler,
    Tool,
    Usage,
)

# A scripted reply: a finished reply's text or object, a whole reply as it is, or an error the
# call raises.
Reply = str | Completion | BaseModel | StructuredCompletion[Any] | ChatReply | Exception


@dataclass(frozen=True)
class Call:
    model: str
    instructions: str
    parts: list[Part]
    max_output_tokens: int
    reasoning_effort: ReasoningEffort
    schema: type[BaseModel] | None = None  # set for a structured call


@dataclass(frozen=True)
class ChatCall:
    model: str
    instructions: str
    messages: list[BaseMessage]
    tools: list[Tool]
    max_output_tokens: int
    reasoning_effort: ReasoningEffort
    web_search: bool


# The page the app's fake provider writes for each page a rulebook parse asks for, so a rulebook
# uploaded to an app run with `LLM_PROVIDER=fake`, as the end-to-end tests run it, is ingested
# with no API key.
FAKE_PAGE = "## Rules\n\nThe fake model's text for this page."

# Each word with the spaces after it: how the fake streams a reply's text.
_PIECE = re.compile(r"\s*\S+\s*")


class FakeLLMProvider:
    """Returns the scripted replies in order and records each call, so tests can check them.

    `complete` takes text or a Completion; `complete_structured` takes an object of the schema
    asked for, or a StructuredCompletion; `chat` takes text or a ChatReply, and streams its text
    a word at a time. Each is returned as a finished reply, or as it is; a scripted error is
    raised instead. `calls` records the complete and complete_structured calls, and `chat_calls`
    the chat calls. With `fallback_text`, `complete` answers with it once the scripted replies run
    out, rather than raising.
    """

    def __init__(self, replies: Sequence[Reply], fallback_text: str | None = None) -> None:
        self._replies = list(replies)
        self._fallback_text = fallback_text
        self.calls: list[Call] = []
        self.chat_calls: list[ChatCall] = []
        self.closed = False

    def _next(self) -> Reply:
        if not self._replies:
            raise RuntimeError("FakeLLMProvider has no scripted reply left for this call")
        reply = self._replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return reply

    async def complete(
        self,
        model: str,
        instructions: str,
        parts: list[Part],
        max_output_tokens: int,
        reasoning_effort: ReasoningEffort,
    ) -> Completion:
        self.calls.append(Call(model, instructions, parts, max_output_tokens, reasoning_effort))
        if not self._replies and self._fallback_text is not None:
            return Completion(text=self._fallback_text, complete=True, usage=Usage(0, 0, 0, 0))
        reply = self._next()
        if isinstance(reply, Completion):
            return reply
        if not isinstance(reply, str):
            raise TypeError(f"the scripted reply for complete() isn't text: {reply!r}")
        return Completion(text=reply, complete=True, usage=Usage(0, 0, 0, 0))

    async def complete_structured[T: BaseModel](
        self,
        model: str,
        instructions: str,
        parts: list[Part],
        schema: type[T],
        max_output_tokens: int,
        reasoning_effort: ReasoningEffort,
    ) -> StructuredCompletion[T]:
        self.calls.append(
            Call(model, instructions, parts, max_output_tokens, reasoning_effort, schema)
        )
        reply = self._next()
        if isinstance(reply, StructuredCompletion):
            return cast(StructuredCompletion[T], reply)
        if not isinstance(reply, schema):
            raise TypeError(f"the scripted reply isn't a {schema.__name__}: {reply!r}")
        return StructuredCompletion(value=reply, complete=True, usage=Usage(0, 0, 0, 0))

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
        self.chat_calls.append(
            ChatCall(
                model,
                instructions,
                list(messages),
                list(tools),
                max_output_tokens,
                reasoning_effort,
                web_search,
            )
        )
        reply = self._next()
        if isinstance(reply, str):
            reply = ChatReply(text=reply, complete=True, usage=Usage(0, 0, 0, 0))
        if not isinstance(reply, ChatReply):
            raise TypeError(f"the scripted reply for chat() isn't text or a ChatReply: {reply!r}")
        for piece in _PIECE.findall(reply.text):
            on_text(piece)
        return reply

    async def aclose(self) -> None:
        self.closed = True
