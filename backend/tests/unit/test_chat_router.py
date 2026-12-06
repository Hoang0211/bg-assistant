from langchain_core.messages import AIMessage, AnyMessage, HumanMessage

from app.chat.nodes.router import RouteChoice, route_message
from app.chat.prompts import GAME_SET_NOTE, ROUTER_INSTRUCTIONS, format_conversation
from app.config import get_settings
from app.llm.base import StructuredCompletion, Usage
from app.llm.fake import Call, FakeLLMProvider
from tests.helpers import chat_runtime


async def test_route_message_returns_the_fast_models_route_for_the_recent_turns() -> None:
    settings = get_settings()
    # More turns than the router reads, so the oldest ones are left out.
    messages: list[AnyMessage] = []
    for turn in range(settings.recent_messages):
        messages += [HumanMessage(f"Question {turn}"), AIMessage(f"Answer {turn}")]
    messages.append(HumanMessage("A co-op game for 4?"))
    llm = FakeLLMProvider([RouteChoice(route="recommendation")])

    update = await route_message({"messages": messages}, chat_runtime(llm))

    assert update == {"route": "recommendation"}
    assert llm.calls == [
        Call(
            settings.fast_model,
            ROUTER_INSTRUCTIONS,
            [format_conversation(messages, settings.recent_messages)],
            settings.fast_max_output_tokens,
            settings.fast_reasoning_effort,
            RouteChoice,
        )
    ]
    assert "Question 0" not in str(llm.calls[0].parts[0])


async def test_route_message_tells_the_router_the_chat_is_set_to_a_game() -> None:
    question = HumanMessage("How likely is it that an 8 gets rolled?")
    llm = FakeLLMProvider([RouteChoice(route="rules_question")])

    update = await route_message(
        {"messages": [question], "game_id": 1, "expansion_ids": []}, chat_runtime(llm)
    )

    assert update == {"route": "rules_question"}
    assert llm.calls[0].parts == [
        GAME_SET_NOTE,
        format_conversation([question], get_settings().recent_messages),
    ]


async def test_route_message_sends_a_message_without_a_route_to_the_plain_reply() -> None:
    llm = FakeLLMProvider([StructuredCompletion(None, False, Usage(0, 0, 0, 0))])

    update = await route_message({"messages": [HumanMessage("Hi")]}, chat_runtime(llm))

    assert update == {"route": "other"}
