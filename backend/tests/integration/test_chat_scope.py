import pytest
from langchain_core.messages import SystemMessage
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.chat.prompts import format_scope
from app.chat.scope import scope_note
from app.llm.fake import FakeLLMProvider
from tests.helpers import add_game, chat_context

DELETED = "deleted"  # no game with its id in the library: deleted since the chat was set to it


@pytest.mark.parametrize(
    ("game", "expansions", "expected"),
    [
        pytest.param("Catan", ["Seafarers"], ("Catan", ["Seafarers"]), id="game and expansions"),
        pytest.param("Catan", [], ("Catan", []), id="no expansions in play"),
        pytest.param(
            "Catan", ["Seafarers", DELETED], ("Catan", ["Seafarers"]), id="expansion deleted"
        ),
        pytest.param(DELETED, [], None, id="game deleted"),
        pytest.param(None, [], None, id="no game set"),
    ],
)
async def test_scope_note(
    db_session: AsyncSession,
    sessionmaker: async_sessionmaker[AsyncSession],
    game: str | None,
    expansions: list[str],
    expected: tuple[str, list[str]] | None,
) -> None:
    catan = await add_game(db_session, "Catan")
    games = {"Catan": catan, "Seafarers": await add_game(db_session, "Seafarers", base=catan)}
    ids = {name: added.id for name, added in games.items()} | {DELETED: 999}

    note = await scope_note(
        chat_context(FakeLLMProvider([]), sessionmaker),
        {
            "messages": [],
            "game_id": ids[game] if game is not None else None,
            "expansion_ids": [ids[name] for name in expansions],
        },
    )

    if expected is None:
        assert note is None
    else:
        named, in_play = expected
        assert note == SystemMessage(format_scope(games[named], [games[e] for e in in_play]))
