from typing import Any

import pytest
from langchain_core.messages import AIMessage, AnyMessage, HumanMessage, SystemMessage

from app.chat.nodes.recommend import after_filters, write_recommendation
from app.chat.prompts import PLAYERS_QUESTION, RECOMMEND_INSTRUCTIONS, format_recommendations
from app.chat.state import ChatState, RecommendationResult
from app.config import get_settings
from app.llm.fake import ChatCall, FakeLLMProvider
from tests.helpers import chat_runtime, wanted

REQUEST = HumanMessage("Recommend a game.")


ANSWERED = [REQUEST, AIMessage(PLAYERS_QUESTION), HumanMessage("It doesn't matter")]


@pytest.mark.parametrize(
    ("asked", "messages", "next_node"),
    [
        ({"players": 2}, [REQUEST], "query_games"),
        ({}, [REQUEST], "ask_players"),
        ({"genres": ["Cooperative"], "mood": ["relaxing"]}, [REQUEST], "ask_players"),
        ({}, ANSWERED, "query_games"),
        (
            {},
            [*ANSWERED, AIMessage("Try Azul."), HumanMessage("Recommend another game.")],
            "ask_players",
        ),
    ],
    ids=[
        "players given",
        "nothing given",
        "only the genre and mood given",
        "just answered the question",
        "asked for an earlier request",
    ],
)
def test_after_filters_searches_when_the_player_count_is_known_or_was_just_asked_for(
    asked: dict[str, Any], messages: list[AnyMessage], next_node: str
) -> None:
    state: ChatState = {"filters": wanted(**asked).model_dump(), "messages": messages}

    assert after_filters(state) == next_node


async def test_write_recommendation_explains_the_games_found_and_keeps_their_cards() -> None:
    settings = get_settings()
    found = RecommendationResult(games=[], total=0, relaxed=[])
    llm = FakeLLMProvider(["No game fits; try a longer play time."])

    update = await write_recommendation(
        {"messages": [REQUEST], "recommendations": found}, chat_runtime(llm)
    )

    assert update == {
        "messages": [
            AIMessage(
                "No game fits; try a longer play time.",
                response_metadata={"recommendations": found},
            )
        ]
    }
    assert llm.chat_calls == [
        ChatCall(
            settings.chat_model,
            RECOMMEND_INSTRUCTIONS,
            # The games found are a developer note at the end, sent with this request only.
            [REQUEST, SystemMessage(format_recommendations(found))],
            [],
            settings.chat_max_output_tokens,
            settings.chat_reasoning_effort,
            False,
        )
    ]
