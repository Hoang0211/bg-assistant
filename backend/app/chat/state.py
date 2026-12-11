"""What each conversation keeps between messages, and what each run of the graph is given."""

from dataclasses import dataclass
from typing import Annotated, Any, Literal, TypedDict

from langchain_core.messages import AnyMessage
from langgraph.graph.message import add_messages
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import Settings
from app.ingestion.embedder import Embedder
from app.llm.base import LLMProvider
from app.retrieval.recommend import RelaxedFilter
from app.retrieval.reranker import Reranker

Route = Literal["recommendation", "rules_question", "other"]


class GameCard(TypedDict):
    """A recommended game: what the answer explains and the UI shows as a card."""

    id: int
    name: str
    is_expansion: bool
    min_players: int | None
    max_players: int | None
    min_play_time_minutes: int | None
    max_play_time_minutes: int | None
    min_age: int | None
    genres: list[str]
    description: str | None


class RecommendationResult(TypedDict):
    games: list[GameCard]  # best first
    total: int  # how many games fit, past the limit too
    relaxed: list[RelaxedFilter]  # the filters dropped to find any


class Clarification(TypedDict):
    """A question the graph stops on until the user answers; options are quick answers."""

    question: str
    options: list[str]
    multiple: bool  # whether the user may pick several options, such as the expansions in play


class Citation(TypedDict):
    """An excerpt a rules answer may cite, kept with its search's tool message, so each answer's
    "[Catan p. 12]" can open the right rulebook at that page."""

    chunk_id: int
    rulebook_id: int
    game_name: str
    section_path: str
    page_start: int
    page_end: int


class WebPage(TypedDict):
    """A page a web answer cites, kept with its message, so the UI can link to it."""

    title: str
    url: str


# The state holds plain data (dicts, lists, LangChain messages) only: the checkpointer saves it,
# and LangGraph warns that loading other classes from a checkpoint will be blocked.
class _Written(TypedDict, total=False):
    """The keys that exist once a node has written them."""

    route: Route  # the latest message's route
    filters: dict[str, Any]  # the latest recommendation request, a RecommendationFilter's fields
    recommendations: RecommendationResult  # the latest recommendation's games
    # The game the rules questions are about and its expansions in play: saved by the rules
    # agent's last successful search, or set by the user, so follow-ups don't ask again. The
    # user's None clears it.
    game_id: int | None
    expansion_ids: list[int]


class ChatState(_Written):
    """What a node reads. Every run starts with the user's message, so messages are always there."""

    messages: Annotated[list[AnyMessage], add_messages]  # a node's new messages are appended


class ChatUpdate(_Written, total=False):
    """What a node returns: only the keys it changes."""

    messages: list[AnyMessage]


@dataclass(frozen=True)
class ChatContext:
    """What every node of a run can use, given by the caller (the API, the CLI or a test)."""

    settings: Settings
    llm: LLMProvider
    sessionmaker: async_sessionmaker[AsyncSession]
    embedder: Embedder  # embeds the rules agent's search queries
    reranker: Reranker | None  # reorders their results; None when reranking is off
