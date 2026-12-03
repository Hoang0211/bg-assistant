"""The recommendation path: read the request, ask for the player count when it's missing, find
the games that fit, and explain them."""

import logging
from collections.abc import Sequence
from typing import Literal

from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, SystemMessage
from langgraph.runtime import Runtime
from langgraph.types import interrupt

from app.chat.prompts import (
    FILTER_INSTRUCTIONS,
    PLAYERS_OPTIONS,
    PLAYERS_QUESTION,
    RECOMMEND_INSTRUCTIONS,
    format_conversation,
    format_genres,
    format_recommendations,
)
from app.chat.state import ChatContext, ChatState, ChatUpdate, Clarification, GameCard
from app.chat.stream_reply import stream_reply
from app.db.models import Game
from app.retrieval.recommend import RecommendationFilter, library_genres, recommend_games

logger = logging.getLogger(__name__)

_NOTHING_ASKED = RecommendationFilter(
    players=None,
    max_play_time=None,
    youngest_age=None,
    genres=[],
    mood=[],
    include_expansions=False,
)


async def extract_filters(state: ChatState, runtime: Runtime[ChatContext]) -> ChatUpdate:
    """The recommendation request, read from the latest turns with the library's genres at hand.

    A reply with no request, cut off or refused, counts as nothing asked for, so the user is
    asked how many will play.
    """
    context = runtime.context
    settings = context.settings
    async with context.sessionmaker() as session:
        genres = await library_genres(session)
    completion = await context.llm.complete_structured(
        settings.fast_model,
        FILTER_INSTRUCTIONS,
        [format_genres(genres), format_conversation(state["messages"], settings.recent_messages)],
        RecommendationFilter,
        settings.fast_max_output_tokens,
        settings.fast_reasoning_effort,
    )
    wanted = completion.value
    if wanted is None:
        logger.warning("the recommendation request couldn't be read; asking for one")
        wanted = _NOTHING_ASKED
    return {"filters": wanted.model_dump()}


def _just_asked(messages: Sequence[BaseMessage]) -> bool:
    """Whether the user's last message answers the player count question."""
    return (
        len(messages) >= 2
        and isinstance(messages[-2], AIMessage)
        and messages[-2].text == PLAYERS_QUESTION
    )


def _request(state: ChatState) -> RecommendationFilter:
    filters = state.get("filters")
    assert filters is not None  # extract_filters runs before every node that reads it
    return RecommendationFilter.model_validate(filters)


def after_filters(state: ChatState) -> Literal["query_games", "ask_players"]:
    """Search when the player count is known; otherwise ask for it, but only once per request,
    so an answer like "it doesn't matter" gets games instead of the same question again.

    Nothing else is asked for: a missing play time, genre or mood only makes the search broader.
    """
    if _request(state).players is not None or _just_asked(state["messages"]):
        return "query_games"
    return "ask_players"


async def ask_players(state: ChatState) -> ChatUpdate:
    """Stop until the user says how many will play, then add the question and answer to the chat.

    The graph then sends the answer to the router, so a reply about something else is answered
    on its own path. LangGraph runs the node again from the start when the answer comes, so
    nothing happens before interrupt().
    """
    answer = interrupt(
        Clarification(question=PLAYERS_QUESTION, options=PLAYERS_OPTIONS, multiple=False)
    )
    return {"messages": [AIMessage(PLAYERS_QUESTION), HumanMessage(str(answer))]}


def _card(game: Game) -> GameCard:
    return GameCard(
        id=game.id,
        name=game.name,
        is_expansion=game.is_expansion,
        min_players=game.min_players,
        max_players=game.max_players,
        min_play_time_minutes=game.min_play_time_minutes,
        max_play_time_minutes=game.max_play_time_minutes,
        min_age=game.min_age,
        genres=list(game.genres),
        description=game.description,
    )


async def query_games(state: ChatState, runtime: Runtime[ChatContext]) -> ChatUpdate:
    """The games that fit the request, best first, as cards for the answer and the UI."""
    context = runtime.context
    async with context.sessionmaker() as session:
        found = await recommend_games(
            session, _request(state), context.settings.recommendation_results
        )
        cards = [_card(game) for game in found.games]
    return {"recommendations": {"games": cards, "total": found.total, "relaxed": found.relaxed}}


async def write_recommendation(state: ChatState, runtime: Runtime[ChatContext]) -> ChatUpdate:
    """The answer, explaining each game found from its details only, so it never invents one.

    The games' cards go with the message, like a web answer's pages, so the chat shows them
    again when it's opened later; the state keeps only the latest recommendation's.
    """
    settings = runtime.context.settings
    result = state.get("recommendations")
    assert result is not None  # query_games runs first
    # The games found are added to this request only, not kept in the conversation: the answer
    # names them, and the state keeps their cards.
    found = SystemMessage(format_recommendations(result))
    message = await stream_reply(
        runtime,
        settings.chat_model,
        settings.chat_reasoning_effort,
        settings.chat_max_output_tokens,
        RECOMMEND_INSTRUCTIONS,
        [*state["messages"], found],
    )
    message.response_metadata["recommendations"] = result
    return {"messages": [message]}
