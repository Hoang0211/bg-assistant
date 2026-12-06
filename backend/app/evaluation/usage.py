"""Counting the tokens an eval spends, for calls made deep inside the chat graph."""

from collections.abc import Sequence

from langchain_core.messages import BaseMessage
from pydantic import BaseModel

from app.llm.base import (
    ChatReply,
    Completion,
    LLMProvider,
    Part,
    ReasoningEffort,
    StructuredCompletion,
    TextHandler,
    Tool,
    Usage,
)

NO_USAGE = Usage(input_tokens=0, cached_tokens=0, output_tokens=0, reasoning_tokens=0)


def add_usage(first: Usage, second: Usage) -> Usage:
    return Usage(
        input_tokens=first.input_tokens + second.input_tokens,
        cached_tokens=first.cached_tokens + second.cached_tokens,
        output_tokens=first.output_tokens + second.output_tokens,
        reasoning_tokens=first.reasoning_tokens + second.reasoning_tokens,
    )


class UsageMeter:
    """An LLM provider that passes every call on to another and adds up the tokens they used."""

    def __init__(self, llm: LLMProvider) -> None:
        self._llm = llm
        self.usage = NO_USAGE

    async def complete(
        self,
        model: str,
        instructions: str,
        parts: list[Part],
        max_output_tokens: int,
        reasoning_effort: ReasoningEffort,
    ) -> Completion:
        completion = await self._llm.complete(
            model, instructions, parts, max_output_tokens, reasoning_effort
        )
        self.usage = add_usage(self.usage, completion.usage)
        return completion

    async def complete_structured[T: BaseModel](
        self,
        model: str,
        instructions: str,
        parts: list[Part],
        schema: type[T],
        max_output_tokens: int,
        reasoning_effort: ReasoningEffort,
    ) -> StructuredCompletion[T]:
        completion = await self._llm.complete_structured(
            model, instructions, parts, schema, max_output_tokens, reasoning_effort
        )
        self.usage = add_usage(self.usage, completion.usage)
        return completion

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
        reply = await self._llm.chat(
            model,
            instructions,
            messages,
            tools,
            max_output_tokens,
            reasoning_effort,
            on_text,
            web_search,
        )
        self.usage = add_usage(self.usage, reply.usage)
        return reply

    async def aclose(self) -> None:
        """Leaves the wrapped provider open: whoever made it closes it."""
