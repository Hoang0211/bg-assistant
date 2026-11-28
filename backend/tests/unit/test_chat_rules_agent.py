from typing import Literal

import pytest
from langchain_core.messages import AIMessage, AnyMessage, HumanMessage, SystemMessage, ToolMessage
from langchain_core.messages.tool import tool_call

from app.chat.nodes.rules_agent import after_agent, rules_agent, run_tools
from app.chat.prompts import LAST_ROUND_NOTE, RULES_INSTRUCTIONS
from app.chat.tools import ASK_USER, FIND_GAMES, SEARCH_RULES
from app.config import get_settings
from app.llm.fake import ChatCall, FakeLLMProvider
from tests.helpers import chat_runtime

QUESTION = HumanMessage("How does the robber work in Catan?")


def _round(call_id: str, name: str = "find_games") -> list[AnyMessage]:
    """One tool call by the agent and its result."""
    args = {"question": "Which game?", "options": [], "multiple": False}
    if name != ASK_USER.name:
        args = {"query": "catan"}
    return [
        AIMessage("", tool_calls=[tool_call(name=name, args=args, id=call_id)]),
        ToolMessage("[]", tool_call_id=call_id, name=name),
    ]


def _rounds(count: int) -> list[AnyMessage]:
    return [message for index in range(count) for message in _round(f"call_{index}")]


async def test_rules_agent_offers_its_tools_with_the_whole_conversation() -> None:
    settings = get_settings()
    messages = [QUESTION, *_round("call_1")]
    llm = FakeLLMProvider(["The robber blocks a hex [Catan p. 8]."])

    update = await rules_agent({"messages": messages}, chat_runtime(llm))

    assert update == {"messages": [AIMessage("The robber blocks a hex [Catan p. 8].")]}
    assert llm.chat_calls == [
        ChatCall(
            settings.chat_model,
            RULES_INSTRUCTIONS,
            [*messages],
            [FIND_GAMES, SEARCH_RULES, ASK_USER],
            settings.chat_max_output_tokens,
            settings.chat_reasoning_effort,
            False,
        )
    ]


async def test_rules_agent_must_answer_without_tools_once_its_rounds_are_used() -> None:
    messages = [QUESTION, *_rounds(get_settings().agent_tool_rounds)]
    llm = FakeLLMProvider(["I couldn't find it."])

    await rules_agent({"messages": messages}, chat_runtime(llm))

    [call] = llm.chat_calls
    assert call.tools == []
    assert call.messages == [*messages, SystemMessage(LAST_ROUND_NOTE)]


@pytest.mark.parametrize(
    "messages",
    [
        [QUESTION, *_rounds(get_settings().agent_tool_rounds - 1)],
        [*_rounds(get_settings().agent_tool_rounds), QUESTION],
        [
            QUESTION,
            *_rounds(get_settings().agent_tool_rounds - 1),
            *_round("call_ask", ASK_USER.name),
        ],
    ],
    ids=["one round left", "rounds for an earlier message", "questions to the user"],
)
async def test_rules_agent_counts_only_its_lookups_since_the_users_message(
    messages: list[AnyMessage],
) -> None:
    llm = FakeLLMProvider(["The robber blocks a hex."])

    await rules_agent({"messages": messages}, chat_runtime(llm))

    [call] = llm.chat_calls
    assert call.tools == [FIND_GAMES, SEARCH_RULES, ASK_USER]
    assert call.messages == messages


@pytest.mark.parametrize(
    ("reply", "step"),
    [
        (AIMessage("The robber blocks a hex."), "answer"),
        (_round("call_1", SEARCH_RULES.name)[0], "tools"),
        (_round("call_1", ASK_USER.name)[0], "clarify"),
    ],
    ids=["answer", "search", "question"],
)
def test_after_agent_follows_the_agents_reply(
    reply: AIMessage, step: Literal["tools", "clarify", "answer"]
) -> None:
    assert after_agent({"messages": [QUESTION, reply]}) == step


async def test_run_tools_refuses_a_tool_the_agent_does_not_have() -> None:
    call = AIMessage("", tool_calls=[tool_call(name="roll_dice", args={}, id="call_1")])

    with pytest.raises(ValueError, match="a tool it doesn't have: roll_dice"):
        await run_tools({"messages": [QUESTION, call]}, chat_runtime(FakeLLMProvider([])))
