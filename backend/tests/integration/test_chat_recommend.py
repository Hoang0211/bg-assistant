from langchain_core.messages import AIMessage, AnyMessage, HumanMessage
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.chat.nodes.recommend import extract_filters, query_games
from app.chat.prompts import FILTER_INSTRUCTIONS, format_conversation, format_genres
from app.chat.state import ChatState, GameCard
from app.config import get_settings
from app.db.models import Game
from app.llm.base import StructuredCompletion, Usage
from app.llm.fake import Call, FakeLLMProvider
from app.retrieval.recommend import RecommendationFilter
from tests.helpers import chat_runtime, wanted

MESSAGES: list[AnyMessage] = [
    HumanMessage("A co-op game for 4?"),
    AIMessage("Try Pandemic."),
    HumanMessage("Something shorter?"),
]


async def test_extract_filters_reads_the_request_with_the_librarys_genres(
    db_session: AsyncSession, sessionmaker: async_sessionmaker[AsyncSession]
) -> None:
    settings = get_settings()
    db_session.add_all(
        [Game(name="Pandemic", genres=["Cooperative"]), Game(name="Codenames", genres=["Party"])]
    )
    await db_session.flush()
    request = wanted(players=4, max_play_time=45, genres=["Cooperative"])
    llm = FakeLLMProvider([request])

    update = await extract_filters({"messages": MESSAGES}, chat_runtime(llm, sessionmaker))

    assert update == {"filters": request.model_dump()}
    assert llm.calls == [
        Call(
            settings.fast_model,
            FILTER_INSTRUCTIONS,
            [
                format_genres(["Cooperative", "Party"]),
                format_conversation(MESSAGES, settings.recent_messages),
            ],
            settings.fast_max_output_tokens,
            settings.fast_reasoning_effort,
            RecommendationFilter,
        )
    ]


async def test_extract_filters_counts_an_unread_request_as_nothing_asked(
    sessionmaker: async_sessionmaker[AsyncSession],
) -> None:
    llm = FakeLLMProvider([StructuredCompletion(None, False, Usage(0, 0, 0, 0))])

    update = await extract_filters({"messages": MESSAGES}, chat_runtime(llm, sessionmaker))

    assert update == {"filters": wanted().model_dump()}


async def test_query_games_returns_the_games_that_fit_as_cards(
    db_session: AsyncSession, sessionmaker: async_sessionmaker[AsyncSession]
) -> None:
    azul = Game(
        name="Azul",
        description="Draft tiles to decorate a palace.",
        min_players=2,
        max_players=4,
        min_play_time_minutes=30,
        max_play_time_minutes=45,
        min_age=8,
        genres=["Abstract"],
    )
    db_session.add_all([azul, Game(name="Codenames", min_players=4, max_players=8)])
    await db_session.flush()
    # Nothing is under 20 minutes, so the play time is dropped.
    state: ChatState = {
        "messages": MESSAGES,
        "filters": wanted(players=2, max_play_time=20).model_dump(),
    }

    update = await query_games(state, chat_runtime(FakeLLMProvider([]), sessionmaker))

    assert update == {
        "recommendations": {
            "games": [
                GameCard(
                    id=azul.id,
                    name="Azul",
                    is_expansion=False,
                    min_players=2,
                    max_players=4,
                    min_play_time_minutes=30,
                    max_play_time_minutes=45,
                    min_age=8,
                    genres=["Abstract"],
                    description="Draft tiles to decorate a palace.",
                )
            ],
            "total": 1,
            "relaxed": ["max_play_time"],
        }
    }


async def test_query_games_searches_the_whole_library_when_the_chat_is_set_to_a_game(
    db_session: AsyncSession, sessionmaker: async_sessionmaker[AsyncSession]
) -> None:
    catan, azul = Game(name="Catan"), Game(name="Azul")
    db_session.add_all([catan, azul])
    await db_session.flush()
    state: ChatState = {"messages": MESSAGES, "filters": wanted().model_dump(), "game_id": catan.id}

    update = await query_games(state, chat_runtime(FakeLLMProvider([]), sessionmaker))

    assert [card["name"] for card in update["recommendations"]["games"]] == ["Azul", "Catan"]
