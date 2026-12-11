import time
from concurrent.futures import ThreadPoolExecutor

import pytest

from app.config import get_settings
from app.retrieval.reranker import FakeReranker, LazyReranker, create_reranker
from app.retrieval.search import describe_search


class _CountingMaker:
    """Makes fake rerankers and counts them, failing first if given errors."""

    def __init__(self, *failures: Exception, delay: float = 0) -> None:
        self.made = 0
        self._failures = list(failures)
        self._delay = delay

    def __call__(self) -> FakeReranker:
        time.sleep(self._delay)  # a slow load, like the real model's
        if self._failures:
            raise self._failures.pop(0)
        self.made += 1
        return FakeReranker()


def test_fake_reranker_scores_a_text_by_the_query_words_it_has() -> None:
    scores = FakeReranker().score("Roll a 7", ["Roll a die.", "roll A 7!", "Build a road."])

    assert scores == [2.0, 3.0, 1.0]


def test_lazy_reranker_creates_the_reranker_on_its_first_use_only() -> None:
    maker = _CountingMaker()
    reranker = LazyReranker(maker)
    made_before_use = maker.made

    scores = reranker.score("Roll a 7", ["Roll a die."])

    assert made_before_use == 0
    assert maker.made == 1
    assert scores == FakeReranker().score("Roll a 7", ["Roll a die."])


def test_lazy_reranker_creates_it_once_when_threads_ask_together() -> None:
    maker = _CountingMaker(delay=0.05)
    reranker = LazyReranker(maker)

    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(lambda query: reranker.score(query, ["text"]), ["a", "b", "c", "d"]))

    assert maker.made == 1


def test_lazy_reranker_tries_again_after_a_failed_load() -> None:
    maker = _CountingMaker(OSError("model files not found"))
    reranker = LazyReranker(maker)

    with pytest.raises(OSError, match="model files not found"):
        reranker.load()
    reranker.load()

    assert maker.made == 1


def test_create_reranker_returns_a_reranker_that_loads_on_first_use() -> None:
    settings = get_settings().model_copy(update={"rerank": True})

    assert isinstance(create_reranker(settings), LazyReranker)


def test_create_reranker_returns_none_when_reranking_is_off() -> None:
    settings = get_settings().model_copy(update={"rerank": False})

    assert create_reranker(settings) is None


@pytest.mark.parametrize(
    ("rerank", "description"),
    [
        (False, "hybrid search's top 5"),
        (True, "hybrid search's top 20, reranked by cross-encoder/x, then the top 5"),
    ],
)
def test_describe_search_says_how_a_search_picks_its_chunks(rerank: bool, description: str) -> None:
    settings = get_settings().model_copy(
        update={
            "rerank": rerank,
            "reranker_model": "cross-encoder/x",
            "rerank_candidates": 20,
            "search_results": 5,
        }
    )

    assert describe_search(settings) == description
