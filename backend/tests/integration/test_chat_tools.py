import uuid

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.chat.tools import RulebookState, RulesSearch, find_games, search_rules
from app.config import Settings, get_settings
from app.db.models import Chunk, ChunkType, Game, Rulebook, RulebookStatus
from app.ingestion.embedder import FakeEmbedder
from app.retrieval.hybrid import format_excerpt

EMBEDDER = FakeEmbedder()


def _settings(**changes: int) -> Settings:
    return get_settings().model_copy(update=changes)


async def _add_game(db_session: AsyncSession, name: str, base: Game | None = None) -> Game:
    game = Game(name=name, is_expansion=base is not None, base_game_id=base.id if base else None)
    db_session.add(game)
    await db_session.flush()
    return game


async def _add_rulebook(
    db_session: AsyncSession,
    game: Game,
    status: RulebookStatus = RulebookStatus.READY,
    chunks: list[str] | None = None,
) -> Rulebook:
    rulebook = Rulebook(
        game_id=game.id,
        filename=f"{game.name}.pdf",
        storage_path=f"{game.name}.pdf",
        page_count=10,
        sha256=uuid.uuid4().hex * 2,
        status=status,
    )
    db_session.add(rulebook)
    await db_session.flush()
    for content in chunks or []:
        db_session.add(
            Chunk(
                rulebook_id=rulebook.id,
                game_id=game.id,
                section_path="Rules",
                chunk_type=ChunkType.SECTION,
                page_start=3,
                page_end=3,
                content=content,
                embedding=EMBEDDER.embed_query(content),
            )
        )
    await db_session.flush()
    return rulebook


async def _family_names(db_session: AsyncSession, query: str, **changes: int) -> list[str]:
    families = await find_games(db_session, _settings(**changes), query)
    return [family.game.name for family in families]


@pytest.mark.parametrize(
    ("query", "names"),
    [
        ("catan", ["Catan"]),
        ("settlers of catan", ["Catan"]),
        ("salt", ["Sea Salt & Paper"]),
        ("splender", ["Splendor"]),
        ("wingspan", []),
    ],
    ids=["same name", "name inside the query", "query inside the name", "typo", "no match"],
)
async def test_find_games_matches_names_like_the_query(
    db_session: AsyncSession, query: str, names: list[str]
) -> None:
    for name in ["Catan", "Carcassonne", "Sea Salt & Paper", "Splendor"]:
        await _add_game(db_session, name)

    assert await _family_names(db_session, query) == names


async def test_find_games_returns_a_matched_expansions_whole_family(
    db_session: AsyncSession,
) -> None:
    catan = await _add_game(db_session, "Catan")
    seafarers = await _add_game(db_session, "Seafarers", base=catan)
    cities = await _add_game(db_session, "Cities & Knights", base=catan)

    [family] = await find_games(db_session, _settings(), "seafarers")

    assert family.game.id == catan.id
    assert [expansion.id for expansion in family.expansions] == [cities.id, seafarers.id]


async def test_find_games_returns_a_family_once_when_several_of_its_games_match(
    db_session: AsyncSession,
) -> None:
    catan = await _add_game(db_session, "Catan")
    await _add_game(db_session, "Catan: Seafarers", base=catan)

    assert await _family_names(db_session, "catan") == ["Catan"]


async def test_find_games_returns_the_closest_name_first(db_session: AsyncSession) -> None:
    await _add_game(db_session, "Catan")
    await _add_game(db_session, "Catan Junior")

    # "Catan" is inside the query, so it scores as high as Catan Junior on the words; the whole
    # name decides.
    assert await _family_names(db_session, "catan junior") == ["Catan Junior", "Catan"]


async def test_find_games_returns_at_most_the_candidates_setting(db_session: AsyncSession) -> None:
    for name in ["Catan", "Catan Junior", "Catan Dice"]:
        await _add_game(db_session, name)

    assert await _family_names(db_session, "catan", game_candidates=2) == ["Catan", "Catan Dice"]


async def test_find_games_returns_an_expansion_without_its_base_game_as_its_own_family(
    db_session: AsyncSession,
) -> None:
    pepper = Game(name="Extra Pepper", is_expansion=True)
    db_session.add(pepper)
    await db_session.flush()

    [family] = await find_games(db_session, _settings(), "extra pepper")

    assert (family.game.id, family.game.is_expansion, family.expansions) == (pepper.id, True, [])


@pytest.mark.parametrize(
    ("rulebooks", "state"),
    [
        ([(RulebookStatus.READY, True)], RulebookState.SEARCHABLE),
        ([(RulebookStatus.PROCESSING, True)], RulebookState.SEARCHABLE),
        ([(RulebookStatus.FAILED, True)], RulebookState.SEARCHABLE),
        ([(RulebookStatus.UPLOADED, False)], RulebookState.PROCESSING),
        (
            [(RulebookStatus.FAILED, False), (RulebookStatus.PROCESSING, False)],
            RulebookState.PROCESSING,
        ),
        ([(RulebookStatus.FAILED, False)], RulebookState.FAILED),
        ([(RulebookStatus.READY, False)], RulebookState.NONE),
        ([], RulebookState.NONE),
    ],
    ids=[
        "ready",
        "reindexing, old chunks kept",
        "reindex failed, old chunks kept",
        "uploaded",
        "one failed, one processing",
        "failed",
        "ready with no text",
        "no rulebook",
    ],
)
async def test_find_games_tells_whether_each_rulebook_can_be_searched(
    db_session: AsyncSession,
    rulebooks: list[tuple[RulebookStatus, bool]],
    state: RulebookState,
) -> None:
    catan = await _add_game(db_session, "Catan")
    for status, has_chunks in rulebooks:
        await _add_rulebook(db_session, catan, status, ["Roll the dice."] if has_chunks else [])

    [family] = await find_games(db_session, _settings(), "catan")

    assert family.game.rulebook == state


async def test_find_games_tells_each_expansions_rulebook_state(db_session: AsyncSession) -> None:
    catan = await _add_game(db_session, "Catan")
    seafarers = await _add_game(db_session, "Seafarers", base=catan)
    await _add_rulebook(db_session, seafarers, chunks=["Build ships."])

    [family] = await find_games(db_session, _settings(), "catan")

    assert family.game.rulebook == RulebookState.NONE
    assert [expansion.rulebook for expansion in family.expansions] == [RulebookState.SEARCHABLE]


async def test_search_rules_searches_the_base_game_and_the_chosen_expansions_only(
    db_session: AsyncSession,
) -> None:
    catan = await _add_game(db_session, "Catan")
    seafarers = await _add_game(db_session, "Seafarers", base=catan)
    cities = await _add_game(db_session, "Cities & Knights", base=catan)
    await _add_rulebook(db_session, catan, chunks=["Roll the dice."])
    await _add_rulebook(db_session, seafarers, chunks=["Build ships."])
    await _add_rulebook(db_session, cities, chunks=["Build knights."])

    search = await search_rules(
        db_session, EMBEDDER, _settings(), catan.id, [seafarers.id], "build"
    )

    assert {result.game_name for result in search.results} == {"Catan", "Seafarers"}
    assert search.text == "\n\n".join(format_excerpt(result) for result in search.results)


async def test_search_rules_tells_the_agent_when_the_game_is_not_in_the_library(
    db_session: AsyncSession,
) -> None:
    search = await search_rules(db_session, EMBEDDER, _settings(), 999, [], "build")

    assert search == RulesSearch(
        "There's no game 999 in the library. Call find_games for the ids.", []
    )


async def test_search_rules_tells_the_agent_when_the_game_is_an_expansion(
    db_session: AsyncSession,
) -> None:
    catan = await _add_game(db_session, "Catan")
    seafarers = await _add_game(db_session, "Seafarers", base=catan)

    search = await search_rules(db_session, EMBEDDER, _settings(), seafarers.id, [], "ships")

    assert search == RulesSearch(
        f"Seafarers is an expansion of game {catan.id}: pass that as game_id, and "
        f"{seafarers.id} in expansion_ids.",
        [],
    )


async def test_search_rules_tells_the_agent_when_an_expansion_is_another_games(
    db_session: AsyncSession,
) -> None:
    catan = await _add_game(db_session, "Catan")
    splendor = await _add_game(db_session, "Splendor")
    cities = await _add_game(db_session, "Cities of Splendor", base=splendor)
    seafarers = await _add_game(db_session, "Seafarers", base=catan)

    search = await search_rules(
        db_session, EMBEDDER, _settings(), catan.id, [seafarers.id, cities.id, 999], "build"
    )

    assert search == RulesSearch(
        f"{cities.id}, 999 aren't expansions of Catan. Call find_games for its expansions' ids.",
        [],
    )


async def test_search_rules_tells_the_agent_when_no_rulebook_is_searchable(
    db_session: AsyncSession,
) -> None:
    catan = await _add_game(db_session, "Catan")
    await _add_rulebook(db_session, catan, RulebookStatus.PROCESSING)

    search = await search_rules(db_session, EMBEDDER, _settings(), catan.id, [], "build")

    assert search == RulesSearch("None of these games has a searchable rulebook.", [])
