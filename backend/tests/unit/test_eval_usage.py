from pydantic import BaseModel

from app.evaluation.usage import NO_USAGE, UsageMeter, add_usage
from app.llm.base import ChatReply, Completion, StructuredCompletion, Usage
from app.llm.fake import FakeLLMProvider


class _Reply(BaseModel):
    text: str


def _ignore(text: str) -> None:
    pass


def test_add_usage_adds_each_count() -> None:
    assert add_usage(Usage(1, 2, 3, 4), Usage(10, 20, 30, 40)) == Usage(11, 22, 33, 44)


async def test_usage_meter_passes_each_call_on_and_adds_up_its_tokens() -> None:
    completion = Completion("Text.", True, Usage(100, 50, 10, 5))
    structured = StructuredCompletion(_Reply(text="Object."), True, Usage(20, 0, 4, 0))
    reply = ChatReply("Chat.", True, Usage(300, 200, 30, 10))
    llm = FakeLLMProvider([completion, structured, reply])
    meter = UsageMeter(llm)

    assert meter.usage == NO_USAGE
    assert await meter.complete("model", "Do it.", ["Part"], 10, "low") == completion
    assert await meter.complete_structured("model", "Do it.", ["Part"], _Reply, 10, "low") == (
        structured
    )
    assert await meter.chat("model", "Do it.", [], [], 10, "low", _ignore) == reply
    assert meter.usage == Usage(420, 250, 44, 15)
    assert len(llm.calls) == 2
    assert len(llm.chat_calls) == 1


async def test_usage_meter_aclose_leaves_the_provider_open() -> None:
    llm = FakeLLMProvider([])

    await UsageMeter(llm).aclose()

    assert not llm.closed
