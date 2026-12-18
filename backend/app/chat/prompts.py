"""The chat's instructions to the model, and the text it reads besides the conversation.

Each set of instructions is fixed, so every request starts with the same text and OpenAI's
prompt cache can reuse it.
"""

from collections.abc import Sequence

from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, ToolMessage
from langchain_core.messages.tool import ToolCall

from app.chat.state import GameCard, RecommendationResult
from app.chat.tools import ASK_USER, OFFER_WEB_SEARCH
from app.db.models import Game
from app.retrieval.recommend import RelaxedFilter

ROUTER_INSTRUCTIONS = """\
You route the messages of a chat with a board game assistant. The assistant knows the games in \
the user's library and has their rulebooks. A note before the conversation may say the chat is \
set to one of their games. Pick the route for the user's last message:
- recommendation: they want a game suggested or picked from their library, or they change an \
earlier request ("something shorter", "what about for 6?").
- rules_question: they ask how a game is played or what its rules say, including a follow-up \
about a game already being discussed and a question about playing the game the chat is set to \
(such as the odds of a roll).
- other: anything else, such as a greeting, thanks, a question about the assistant, or a \
request that isn't about their games.
A reply to a question the assistant just asked takes that question's route, unless it asks \
for something else instead."""

# Before the conversation the router reads, when the chat is set to a game. Which game doesn't
# change the route, so the router reads no database.
GAME_SET_NOTE = "The chat is set to one of the user's games."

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

RULES_INSTRUCTIONS = """\
You answer rules questions about the board games in the user's library, from their rulebooks.

Finding the game:
- If a note says which game the chat is about, use it, unless the user asks about another game \
or changes which expansions are in play. Otherwise call find_games with the name they wrote.
- If they name no game and no note says which, ask which with ask_user.
- If no game matches, say it isn't in their library. If several might be the one, ask which \
with ask_user, with their names as options.
- If the game has expansions and the user hasn't said which are in play, ask with ask_user, \
with the expansions' names as options and multiple set.
- If the game's rulebook can't be searched (still being processed, not fully read, failed to \
process, or none), say so instead of searching.

Answering:
- Search with search_rules, in the words a rulebook would use. If the excerpts don't answer the \
question, search again with other words.
- Answer only from the excerpts, never from general knowledge. Use every excerpt that covers \
the question, not only the first. If they cover it only in part, answer that part and say \
what's missing; if none covers it, say the rulebook doesn't seem to.
- If the rulebook doesn't cover a question about the game, its rules or its components, or part \
of it, and you have offer_web_search, answer what it covers and say what's missing, then offer \
it in the same reply, with a query that names the game and what's missing. Never offer it for \
anything else.
- Cite the page of each fact as [Catan p. 12] or [Seafarers pp. 6–7]: the game's name from its \
excerpt without "(base game)" or "(expansion)", and one page or range in each bracket.
- When an expansion's rule changes a base game rule, say so.
- Answer first, in a few sentences."""

WEB_INSTRUCTIONS = """\
The user's rulebook doesn't cover their last question about the game, or part of it, and they \
agreed to a web search: the assistant's offer names what's missing. Search the web and answer \
only that, briefly. Prefer official sources: the publisher's FAQ or errata, then the designer's \
answers, then well-known community answers. Say when sources disagree, and when you find no \
clear answer. Don't say that the answer is from the web: the user is already shown that."""

# Starts every web answer, written by the code so it's always there in the same words.
WEB_LABEL = "From the web, not your rulebook:\n\n"

# Asked when a recommendation request has no player count: a game that can't seat everyone is no
# recommendation, while a missing play time or genre only makes the search broader.
PLAYERS_QUESTION = "How many people will play?"

# Quick answers: each count is read as the player count, and "It doesn't matter" leaves it out,
# which is fine, since the question is asked only once per request.
PLAYERS_OPTIONS = ["2", "3", "4", "5", "6 or more", "It doesn't matter"]

# Sent when the model's reply has no text, such as a refusal, so the user always gets an answer.
FALLBACK_REPLY = "Sorry, I couldn't write a reply to that. Please try again."

# Ends a reply cut off before it finished, such as at its output cap, so the user doesn't take
# part of an answer for all of it.
CUT_OFF_NOTE = "\n\n(This answer was cut short. Try asking again.)"

# The error events' messages: a conversation too long for the model fails on every message, since
# the history is never trimmed; any other failure may pass.
TOO_LONG_ERROR = "This chat is too long to continue. Start a new chat."
RUN_FAILED_ERROR = "Something went wrong. Try again."

# The result of a tool call whose run failed before running it: OpenAI refuses a history with a
# call and no result, so without one every later message in the chat would fail.
UNRUN_CALL_RESULT = "Not run: this failed before it finished."

# Added to the rules agent's last call for a message, which can't look anything up.
LAST_ROUND_NOTE = (
    "You've used all your lookups for this message. Answer from the excerpts you have, and say "
    "what you couldn't find."
)

# Asked when the rules agent offers a web search: the first option searches, the second gets a
# short reply, and anything else goes to the router, so a new question is answered.
WEB_QUESTION = "Search the web for this?"
WEB_OPTIONS = ["Search the web", "No thanks"]


# The rules agent's tools that ask the user something; their results are the user's answers.
_ASKING = {ASK_USER.name, OFFER_WEB_SEARCH.name}


def _question(call: ToolCall) -> str | None:
    """What the user is asked when the rules agent makes this call, if anything."""
    if call["name"] == ASK_USER.name:
        question: str = call["args"]["question"]
        return question
    if call["name"] == OFFER_WEB_SEARCH.name:
        return WEB_QUESTION
    return None


def format_conversation(messages: Sequence[BaseMessage], limit: int) -> str:
    """The latest `limit` messages as "User:" and "Assistant:" paragraphs, for a model that reads
    the conversation as one text.

    The rules agent's questions to the user and their answers are kept; its other tool calls and
    their results are left out, since they're its working, not what was said.
    """
    lines = []
    for message in messages:
        if isinstance(message, HumanMessage):
            lines.append(f"User: {message.text}")
        elif isinstance(message, AIMessage):
            if message.text:
                lines.append(f"Assistant: {message.text}")
            questions = (_question(call) for call in message.tool_calls)
            lines.extend(f"Assistant: {question}" for question in questions if question)
        elif isinstance(message, ToolMessage) and message.name in _ASKING:
            lines.append(f"User: {message.text}")
    return "\n\n".join(lines[-limit:])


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


def format_scope(game: Game, expansions: list[Game]) -> str:
    """The note that tells a model which game the chat is about, with each id."""
    in_play = "no expansions"
    if expansions:
        in_play = "the expansions " + ", ".join(f"{e.name} (id {e.id})" for e in expansions)
    return f"The chat is about {game.name} (id {game.id}), with {in_play} in play."
