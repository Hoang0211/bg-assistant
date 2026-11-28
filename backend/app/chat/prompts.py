"""The chat's instructions to the model, and the text it reads besides the conversation.

Each set of instructions is fixed, so every request starts with the same text and OpenAI's
prompt cache can reuse it.
"""

from collections.abc import Sequence

from langchain_core.messages import AIMessage, BaseMessage, HumanMessage

from app.chat.state import GameCard, RecommendationResult
from app.retrieval.recommend import RelaxedFilter

ROUTER_INSTRUCTIONS = """\
You route the messages of a chat with a board game assistant. The assistant knows the games in \
the user's library and has their rulebooks. Pick the route for the user's last message:
- recommendation: they want a game suggested or picked from their library, or they change an \
earlier request ("something shorter", "what about for 6?").
- rules_question: they ask how a game is played or what its rules say, including a follow-up \
about a game already being discussed.
- other: anything else, such as a greeting, thanks, a question about the assistant, or a \
request that isn't about their games.
A reply to a question the assistant just asked takes that question's route, unless it asks \
for something else instead."""

REPLY_INSTRUCTIONS = """\
You are a board game assistant for the user's own library of games. You can recommend games \
from the library, and answer rules questions from the games' rulebooks with page citations. \
Reply briefly to the user's last message. Don't recommend games or explain rules in this reply: \
if they want either, ask them to say which, for example "a cooperative game for 4 players" or \
"can I trade on another player's turn in Catan?"."""

FILTER_INSTRUCTIONS = """\
Read what the user wants in a game to play, from the conversation. Their latest request is the \
one that counts; it may change an earlier one ("something shorter" keeps the rest of the \
request, while a new request replaces it). Fill in only what they said, and leave the rest \
null or empty. For a genre, use the library's spelling of it when one of the library's genres \
means what they asked for."""

RECOMMEND_INSTRUCTIONS = """\
You recommend board games from the user's own library. The last message lists the games a \
search of the library found for their request, best first. Recommend only those games, never \
any other, and use only the details given for them. Say in a sentence why each one fits. If the \
search dropped part of the request to find any, say so first. If more games fit than are \
listed, say how many, and that they can narrow the request. If no game fits, say so and \
suggest what they could change. Be brief."""

# Asked when a recommendation request has no player count: a game that can't seat everyone is no
# recommendation, while a missing play time or genre only makes the search broader.
PLAYERS_QUESTION = "How many people will play?"

# Quick answers: each count is read as the player count, and "It doesn't matter" leaves it out,
# which is fine, since the question is asked only once per request.
PLAYERS_OPTIONS = ["2", "3", "4", "5", "6 or more", "It doesn't matter"]

# Sent when the model's reply has no text, such as a refusal, so the user always gets an answer.
FALLBACK_REPLY = "Sorry, I couldn't write a reply to that. Please try again."


def format_conversation(messages: Sequence[BaseMessage], limit: int) -> str:
    """The latest `limit` turns as "User:" and "Assistant:" paragraphs, for a model that reads
    the conversation as one text.

    Tool calls and their results are left out: they're the agent's working, not what was said.
    """
    turns = []
    for message in messages:
        if isinstance(message, HumanMessage):
            turns.append(f"User: {message.text}")
        elif isinstance(message, AIMessage) and message.text:
            turns.append(f"Assistant: {message.text}")
    return "\n\n".join(turns[-limit:])


def format_genres(genres: list[str]) -> str:
    if not genres:
        return "The library's games have no genres yet."
    return "The library's genres: " + ", ".join(genres)


def _amount(low: int | None, high: int | None, unit: str) -> str | None:
    if low is None and high is None:
        return None
    if low is None:
        return f"up to {high} {unit}"
    if high is None:
        return f"{low}+ {unit}"
    if low == high:
        return f"{low} {unit}"
    return f"{low}–{high} {unit}"


def _game_line(rank: int, game: GameCard) -> str:
    details = [
        "an expansion" if game["is_expansion"] else None,
        _amount(game["min_players"], game["max_players"], "players"),
        _amount(game["min_play_time_minutes"], game["max_play_time_minutes"], "minutes"),
        f"ages {game['min_age']}+" if game["min_age"] is not None else None,
        "genres " + ", ".join(game["genres"]) if game["genres"] else None,
    ]
    line = f"{rank}. {game['name']}"
    if known := [detail for detail in details if detail]:
        line += f" ({'; '.join(known)})"
    if game["description"]:
        line += f": {game['description']}"
    return line


_DROPPED: dict[RelaxedFilter, str] = {"max_play_time": "the play time", "genres": "the genres"}


def format_recommendations(result: RecommendationResult) -> str:
    """The games a recommendation search found, as the model reads them before answering."""
    games = result["games"]
    dropped = " and ".join(_DROPPED[name] for name in result["relaxed"])
    if not games:
        if dropped:
            return f"No game in the library fits the request, even with {dropped} dropped from it."
        return "No game in the library fits the request."
    lines = [
        f"Games from the library that fit the request, best first ({len(games)} of the "
        f"{result['total']} that fit):",
        *(_game_line(rank, game) for rank, game in enumerate(games, start=1)),
    ]
    if dropped:
        lines.append(f"To find these, the search dropped {dropped} from the request.")
    return "\n".join(lines)
