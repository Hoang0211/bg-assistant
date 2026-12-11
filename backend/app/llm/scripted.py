"""The LLM provider the app runs with `LLM_PROVIDER=fake`, as the end-to-end tests run it: no API
key, no network, and replies scripted from the message, so the real chat graph can be driven
through every path.

Rulebook pages:
- Each page a parse asks for is the same text, `FAKE_PAGE`.

The router:
- "recommend", or an answer to the player count question → recommendation.
- "hello" or "thanks" → other.
- Anything else → a rules question.

The recommendation filter:
- Players from "N players", or from an answer to the player count question.
- Genres are the library's genres the user named.

The rules agent, its tools run for real:
- In a chat set to a game, it searches that game's rulebooks for the message.
- Otherwise it looks the message up as a game's name. One game found is searched. Several are
  asked about ("Which game do you mean?"), and the game picked is searched. None found is said so.
- After a search, it answers citing the first excerpt's page. If the message says "online", it
  offers a web search instead.

Answers with nothing to look up:
- A web answer cites one page of example.com.
- A recommendation and a short reply are each a fixed sentence; a recommendation's game cards
  come from the real search.
"""

import json
import re
import uuid
from collections.abc import Sequence
from typing import cast

from langchain_core.messages import BaseMessage, HumanMessage, SystemMessage, ToolMessage
from pydantic import BaseModel

from app.chat.nodes.router import RouteChoice
from app.chat.prompts import PLAYERS_QUESTION, RECOMMEND_INSTRUCTIONS, RULES_INSTRUCTIONS
from app.chat.state import Citation
from app.chat.tools import ASK_USER, FIND_GAMES, OFFER_WEB_SEARCH, SEARCH_RULES
from app.llm.base import (
    ChatReply,
    Completion,
    Part,
    ReasoningEffort,
    StructuredCompletion,
    TextHandler,
    Tool,
    ToolCall,
    Usage,
    WebSource,
)
from app.retrieval.recommend import RecommendationFilter

FAKE_PAGE = "## Rules\n\nThe fake model's text for this page."

WHICH_GAME = "Which game do you mean?"
NOT_FOUND = "I couldn't find that game in your library."
NOT_COVERED = "The rulebook doesn't cover that."
WEB_ANSWER = "The publisher's FAQ answers this."
WEB_PAGE = WebSource("The publisher's FAQ", "https://example.com/faq")
RECOMMENDATION = "These games from your library fit what you asked for."
REPLY = "I can answer rules questions about your games, and suggest games from your library."

_NO_USAGE = Usage(0, 0, 0, 0)
# The user's lines in a conversation as format_conversation writes it, each up to the next line.
_USER_LINE = re.compile(r"(?:^|\n\n)User: (.*?)(?=\n\n(?:User|Assistant): |\Z)", re.DOTALL)
_ASSISTANT_LINE = "Assistant: "
# Each word with the spaces after it: how a reply's text is streamed.
_PIECE = re.compile(r"\s*\S+\s*")


def _last_user_line(conversation: str) -> str:
    lines = _USER_LINE.findall(conversation)
    return lines[-1] if lines else ""


def _answers_players_question(conversation: str) -> bool:
    """Whether the user's last line answers the player count question."""
    before, _, _ = conversation.rpartition("\n\nUser: ")
    return before.endswith(_ASSISTANT_LINE + PLAYERS_QUESTION)


def _route(conversation: str) -> RouteChoice:
    message = _last_user_line(conversation).lower()
    if "recommend" in message or _answers_players_question(conversation):
        return RouteChoice(route="recommendation")
    if re.search(r"\b(hello|thanks)\b", message):
        return RouteChoice(route="other")
    return RouteChoice(route="rules_question")


def _players(conversation: str) -> int | None:
    """The player count the user's last line gives, as "N players" or as the answer to the player
    count question."""
    message = _last_user_line(conversation)
    if _answers_players_question(conversation) and message.isdigit():
        return int(message)
    if found := re.search(r"(\d+)\s+players?\b", message):
        return int(found[1])
    return None


def _filter(genres_note: str, conversation: str) -> RecommendationFilter:
    """The request in the user's last line; `genres_note` is the library's genres, as
    format_genres writes them."""
    message = _last_user_line(conversation).lower()
    _, _, listed = genres_note.partition("The library's genres: ")
    genres = [genre for genre in listed.split(", ") if genre and genre.lower() in message]
    return RecommendationFilter(
        players=_players(conversation),
        max_play_time=None,
        youngest_age=None,
        genres=genres,
        mood=[],
        include_expansions=False,
    )


def _text(text: str) -> ChatReply:
    return ChatReply(text, True, _NO_USAGE)


def _call(tool: Tool, text: str = "", **arguments: object) -> ChatReply:
    call = ToolCall(f"call_{uuid.uuid4().hex}", tool.name, arguments)
    return ChatReply(text, True, _NO_USAGE, [call])


def _scope(notes: Sequence[SystemMessage]) -> tuple[int, list[int]] | None:
    """The game and expansions the chat is set to, from the scope note (format_scope's), if any."""
    for note in notes:
        if note.text.startswith("The chat is about "):
            game_id, *expansion_ids = (int(id_) for id_ in re.findall(r"\(id (\d+)\)", note.text))
            return game_id, expansion_ids
    return None


def _found_games(messages: Sequence[BaseMessage]) -> list[dict[str, object]]:
    """The games the latest find_games call found, as format_games writes them."""
    for message in reversed(messages):
        if isinstance(message, ToolMessage) and message.name == FIND_GAMES.name:
            games: list[dict[str, object]] = json.loads(message.text)
            return games
    return []


def _cite(citation: Citation) -> str:
    first, last = citation["page_start"], citation["page_end"]
    pages = f"p. {first}" if first == last else f"pp. {first}–{last}"
    return f"[{citation['game_name']} {pages}]"


def _asks(message: BaseMessage) -> bool:
    """Whether the message is a question from the user: their message, or what they typed instead
    of answering the web search offer."""
    return isinstance(message, HumanMessage) or (
        isinstance(message, ToolMessage) and message.name == OFFER_WEB_SEARCH.name
    )


def _rules_step(messages: Sequence[BaseMessage], tools: Sequence[Tool]) -> ChatReply:
    """The rules agent's next step, from the conversation and the notes after it."""
    notes = [message for message in messages if isinstance(message, SystemMessage)]
    said = [message for message in messages if not isinstance(message, SystemMessage)]
    question = next(message.text for message in reversed(said) if _asks(message))
    last = said[-1]

    def search(game_id: object, expansion_ids: list[int]) -> ChatReply:
        return _call(SEARCH_RULES, game_id=game_id, expansion_ids=expansion_ids, query=question)

    if _asks(last):
        if (scope := _scope(notes)) is not None:
            return search(*scope)
        return _call(FIND_GAMES, query=question)
    assert isinstance(last, ToolMessage)  # the agent's tool calls are always answered
    if last.name == FIND_GAMES.name:
        games = _found_games(said)
        if not games:
            return _text(NOT_FOUND)
        if len(games) == 1:
            return search(games[0]["id"], [])
        names = [str(game["name"]) for game in games]
        return _call(ASK_USER, question=WHICH_GAME, options=names, multiple=False)
    if last.name == ASK_USER.name:
        picked = [game for game in _found_games(said) if game["name"] == last.text]
        return search(picked[0]["id"], []) if picked else _text(NOT_FOUND)
    citations: list[Citation] = last.artifact or []
    if "online" in question.lower() and any(tool.name == OFFER_WEB_SEARCH.name for tool in tools):
        return _call(OFFER_WEB_SEARCH, NOT_COVERED, query=question)
    if not citations:
        return _text(NOT_COVERED)
    first = citations[0]
    return _text(f"The rulebook covers this under {first['section_path']} {_cite(first)}.")


class ScriptedLLMProvider:
    """The app's fake provider: each reply is scripted from the call, as the module says."""

    async def complete(
        self,
        model: str,
        instructions: str,
        parts: list[Part],
        max_output_tokens: int,
        reasoning_effort: ReasoningEffort,
    ) -> Completion:
        return Completion(text=FAKE_PAGE, complete=True, usage=_NO_USAGE)

    async def complete_structured[T: BaseModel](
        self,
        model: str,
        instructions: str,
        parts: list[Part],
        schema: type[T],
        max_output_tokens: int,
        reasoning_effort: ReasoningEffort,
    ) -> StructuredCompletion[T]:
        # The conversation is the last part of both calls; the filter's first is the genres.
        texts = [part for part in parts if isinstance(part, str)]
        value: BaseModel
        if schema is RouteChoice:
            value = _route(texts[-1])
        elif schema is RecommendationFilter:
            value = _filter(texts[0], texts[-1])
        else:
            raise TypeError(f"the scripted provider has no reply of type {schema.__name__}")
        return StructuredCompletion(value=cast(T, value), complete=True, usage=_NO_USAGE)

    async def chat(
        self,
        model: str,
        instructions: str,
        messages: Sequence[BaseMessage],
        tools: Sequence[Tool],
        max_output_tokens: int,
        reasoning_effort: ReasoningEffort,
        on_text: TextHandler,
        web_search: bool = False,
    ) -> ChatReply:
        if web_search:
            reply = ChatReply(WEB_ANSWER, True, _NO_USAGE, web_sources=[WEB_PAGE])
        elif instructions == RULES_INSTRUCTIONS:
            reply = _rules_step(messages, tools)
        elif instructions == RECOMMEND_INSTRUCTIONS:
            reply = _text(RECOMMENDATION)
        else:
            reply = _text(REPLY)
        for piece in _PIECE.findall(reply.text):
            on_text(piece)
        return reply

    async def aclose(self) -> None:
        pass
