from typing import Literal

import pytest
from langchain_core.messages import AIMessage, AnyMessage, HumanMessage, SystemMessage, ToolMessage
from langchain_core.messages.tool import tool_call

from app.chat.nodes.rules_agent import after_agent, after_confirm, rules_agent, run_tools
from app.chat.prompts import LAST_ROUND_NOTE, RULES_INSTRUCTIONS
from app.chat.tools import ASK_USER, FIND_GAMES, OFFER_WEB_SEARCH, SEARCH_RULES
from app.config import get_settings
from app.llm.fake import ChatCall, FakeLLMProvider
from tests.helpers import chat_runtime

QUESTION = HumanMessage("How does the robber work in Catan?")
ALL_TOOLS = [FIND_GAMES, SEARCH_RULES, ASK_USER, OFFER_WEB_SEARCH]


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
    # An earlier question's lookups, more than the router reads, so any trimming would show.
    messages = [*_rounds(settings.recent_messages), QUESTION, *_round("call_1")]
    llm = FakeLLMProvider(["The robber blocks a hex [Catan p. 8]."])

    update = await rules_agent({"messages": messages}, chat_runtime(llm))

    assert update == {"messages": [AIMessage("The robber blocks a hex [Catan p. 8].")]}
    assert llm.chat_calls == [
        ChatCall(
            settings.chat_model,
            RULES_INSTRUCTIONS,
            [*messages],
            ALL_TOOLS,
            settings.chat_max_output_tokens,
            settings.chat_reasoning_effort,
            False,
        )
    ]


@pytest.mark.parametrize(
    ("rounds", "tools"),
    [(0, [FIND_GAMES, SEARCH_RULES, ASK_USER]), (get_settings().agent_tool_rounds, [])],
    ids=["rounds left", "rounds used"],
)
async def test_rules_agent_never_offers_a_web_search_when_it_is_turned_off(
    rounds: int, tools: list[object]
) -> None:
    settings = get_settings().model_copy(update={"web_search_enabled": False})
    llm = FakeLLMProvider(["The robber blocks a hex."])

    await rules_agent(
        {"messages": [QUESTION, *_rounds(rounds)]}, chat_runtime(llm, settings=settings)
    )

    assert llm.chat_calls[0].tools == tools


async def test_rules_agent_can_only_answer_or_offer_a_web_search_once_its_rounds_are_used() -> None:
    messages = [QUESTION, *_rounds(get_settings().agent_tool_rounds)]
    llm = FakeLLMProvider(["I couldn't find it."])

    await rules_agent({"messages": messages}, chat_runtime(llm))

    [call] = llm.chat_calls
    assert call.tools == [OFFER_WEB_SEARCH]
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
        [
            QUESTION,
            *_rounds(get_settings().agent_tool_rounds - 1),
            *_round("call_offer", OFFER_WEB_SEARCH.name),
        ],
        # The user's answer may be a new question, typed instead of picking an option.
        [
            QUESTION,
            *_rounds(get_settings().agent_tool_rounds),
            *_round("call_ask", ASK_USER.name),
        ],
        [
            QUESTION,
            *_rounds(get_settings().agent_tool_rounds),
            *_round("call_offer", OFFER_WEB_SEARCH.name),
        ],
    ],
    ids=[
        "one round left",
        "rounds for an earlier message",
        "questions to the user",
        "web search offers",
        "rounds before an answer to its question",
        "rounds before an answer to its offer",
    ],
)
async def test_rules_agent_counts_only_its_lookups_since_the_user_last_wrote(
    messages: list[AnyMessage],
) -> None:
    llm = FakeLLMProvider(["The robber blocks a hex."])

    await rules_agent({"messages": messages}, chat_runtime(llm))

    [call] = llm.chat_calls
    assert call.tools == ALL_TOOLS
    assert call.messages == messages


@pytest.mark.parametrize(
    ("reply", "step"),
    [
        (AIMessage("The robber blocks a hex."), "answer"),
        (_round("call_1", SEARCH_RULES.name)[0], "tools"),
        (_round("call_1", ASK_USER.name)[0], "clarify"),
        (_round("call_1", OFFER_WEB_SEARCH.name)[0], "confirm_web"),
    ],
    ids=["answer", "search", "question", "web search offer"],
)
def test_after_agent_follows_the_agents_reply(
    reply: AIMessage, step: Literal["tools", "clarify", "confirm_web", "answer"]
) -> None:
    assert after_agent({"messages": [QUESTION, reply]}) == step


async def test_run_tools_refuses_a_tool_the_agent_does_not_have() -> None:
    call = AIMessage("", tool_calls=[tool_call(name="roll_dice", args={}, id="call_1")])

    with pytest.raises(ValueError, match="a tool it doesn't have: roll_dice"):
        await run_tools({"messages": [QUESTION, call]}, chat_runtime(FakeLLMProvider([])))


@pytest.mark.parametrize(
    ("answer", "step"),
    [
        ("Search the web", "web_answer"),
        ("No thanks", "reply"),
        ("Then how do ports work?", "router"),
    ],
    ids=["yes", "no", "something else"],
)
def test_after_confirm_searches_only_when_the_user_picks_the_search(
    answer: str, step: Literal["web_answer", "reply", "router"]
) -> None:
    offer, _ = _round("call_1", OFFER_WEB_SEARCH.name)
    reply = ToolMessage(answer, tool_call_id="call_1", name=OFFER_WEB_SEARCH.name)

    assert after_confirm({"messages": [QUESTION, offer, reply]}) == step
