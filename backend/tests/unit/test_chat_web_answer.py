from langchain_core.messages import AIMessage, AnyMessage, HumanMessage, ToolMessage

from app.chat.nodes.web_answer import web_answer
from app.chat.prompts import WEB_INSTRUCTIONS, WEB_LABEL
from app.config import get_settings
from app.llm.fake import ChatCall, FakeLLMProvider
from tests.helpers import chat_runtime


async def test_web_answer_searches_the_web_from_the_whole_conversation_with_its_label() -> None:
    settings = get_settings()
    offer = {"id": "call_1", "name": "offer_web_search", "args": {"query": "catan robber desert"}}
    messages: list[AnyMessage] = [
        HumanMessage("Can the robber go back to the desert?"),
        AIMessage("The rulebook doesn't cover this.", tool_calls=[offer]),
        ToolMessage("Search the web", tool_call_id="call_1", name="offer_web_search"),
    ]
    llm = FakeLLMProvider(["Yes, the publisher's FAQ allows it."])

    update = await web_answer({"messages": messages}, chat_runtime(llm))

    assert update == {"messages": [AIMessage(WEB_LABEL + "Yes, the publisher's FAQ allows it.")]}
    assert llm.chat_calls == [
        ChatCall(
            settings.chat_model,
            WEB_INSTRUCTIONS,
            [*messages],
            [],
            settings.chat_max_output_tokens,
            settings.chat_reasoning_effort,
            True,
        )
    ]
