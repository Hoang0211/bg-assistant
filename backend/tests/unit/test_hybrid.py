import pytest

from app.retrieval.hybrid import SearchResult, format_excerpt, reciprocal_rank_fusion


def test_reciprocal_rank_fusion_ranks_ids_found_by_both_searches_first() -> None:
    assert reciprocal_rank_fusion([[1, 2, 3], [3, 4]], k=60) == [3, 1, 2, 4]


def test_reciprocal_rank_fusion_keeps_the_first_seen_order_on_ties() -> None:
    assert reciprocal_rank_fusion([[1, 2], [3, 4]], k=60) == [1, 3, 2, 4]


def test_reciprocal_rank_fusion_returns_nothing_for_empty_rankings() -> None:
    assert reciprocal_rank_fusion([[], []], k=60) == []


@pytest.mark.parametrize(
    ("is_expansion", "pages", "label"),
    [
        (False, (2, 2), "[Catan (base game) › Robber, p. 2]"),
        (True, (4, 5), "[Catan (expansion) › Robber, pp. 4–5]"),
    ],
    ids=["base game, one page", "expansion, a page range"],
)
def test_format_excerpt_heads_the_text_with_its_game_section_and_pages(
    is_expansion: bool, pages: tuple[int, int], label: str
) -> None:
    result = SearchResult(
        chunk_id=1,
        rulebook_id=1,
        game_name="Catan",
        is_expansion=is_expansion,
        section_path="Robber",
        page_start=pages[0],
        page_end=pages[1],
        content="Robber\n\nOn a 7, move the robber.",
    )

    assert format_excerpt(result) == f"{label}\nRobber\n\nOn a 7, move the robber."
