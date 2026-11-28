from langchain_core.messages import AIMessage, AnyMessage, HumanMessage

from app.chat.nodes.reply import reply
from app.chat.prompts import REPLY_INSTRUCTIONS
from app.config import get_settings
from app.llm.fake import ChatCall, FakeLLMProvider
from tests.helpers import chat_runtime


async def test_reply_answers_the_whole_conversation_with_the_fast_model() -> None:
    settings = get_settings()
    messages: list[AnyMessage] = [
        HumanMessage("Hi!"),
        AIMessage("Hello!"),
        HumanMessage("What can you do?"),
    ]
    llm = FakeLLMProvider(["I recommend games and answer rules questions."])

    update = await reply({"messages": messages}, chat_runtime(llm))

    assert update == {"messages": [AIMessage("I recommend games and answer rules questions.")]}
    assert llm.chat_calls == [
        ChatCall(
            settings.fast_model,
            REPLY_INSTRUCTIONS,
            [*messages],
            [],
            settings.fast_max_output_tokens,
            settings.fast_reasoning_effort,
            False,
        )
    ]
