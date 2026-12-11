import pytest

from app.config import get_settings
from app.retrieval.reranker import CrossEncoderReranker


@pytest.fixture(scope="module")
def reranker() -> CrossEncoderReranker:
    return CrossEncoderReranker(get_settings().reranker_model)


def test_cross_encoder_reranker_scores_the_text_that_answers_higher(
    reranker: CrossEncoderReranker,
) -> None:
    answers, unrelated = reranker.score(
        "How many cards do I discard when a 7 is rolled?",
        [
            "Rolling a 7: each player with more than 7 cards discards half of them.",
            "Place the board in the middle of the table.",
        ],
    )

    assert answers > unrelated
