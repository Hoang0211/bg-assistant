"""The note that tells a model which game the chat is about. It's added after the conversation,
for one call only, so the conversation's start stays the same for OpenAI's prompt cache."""

from langchain_core.messages import SystemMessage
from sqlalchemy import select

from app.chat.prompts import format_scope
from app.chat.state import ChatContext, ChatState
from app.db.models import Game


async def scope_note(context: ChatContext, state: ChatState) -> SystemMessage | None:
    """The chat's game and its expansions in play, or None when it's set to no game or its game
    was deleted since. An expansion deleted since is left out."""
    if (game_id := state.get("game_id")) is None:
        return None
    expansion_ids = state.get("expansion_ids", [])
    async with context.sessionmaker() as session:
        games = {
            game.id: game
            for game in await session.scalars(
                select(Game).where(Game.id.in_([game_id, *expansion_ids]))
            )
        }
        if game_id not in games:
            return None
        expansions = [games[id_] for id_ in expansion_ids if id_ in games]
        return SystemMessage(format_scope(games[game_id], expansions))
