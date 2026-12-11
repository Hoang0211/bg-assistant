"""Rerankers score how well each candidate chunk answers a query; higher is better."""

import logging
import re
import threading
from collections.abc import Callable
from functools import partial
from typing import Protocol

from app.config import Settings

logger = logging.getLogger(__name__)


class Reranker(Protocol):
    def score(self, query: str, texts: list[str]) -> list[float]: ...


class FakeReranker:
    """Scores a text by how many of the query's words it has, so tests don't load the model."""

    def score(self, query: str, texts: list[str]) -> list[float]:
        words = set(re.findall(r"\w+", query.lower()))
        return [float(len(words & set(re.findall(r"\w+", text.lower())))) for text in texts]


class CrossEncoderReranker:
    """Scores query and text pairs with a cross-encoder, loaded once when created."""

    def __init__(self, model_name: str) -> None:
        # Imported here because it loads PyTorch (about 10 s), and only searching needs it.
        from sentence_transformers import CrossEncoder

        self._model = CrossEncoder(model_name)

    def score(self, query: str, texts: list[str]) -> list[float]:
        scores: list[float] = self._model.predict([(query, text) for text in texts]).tolist()
        return scores


class LazyReranker:
    """A reranker created on its first use, so starting the app doesn't wait for the model.

    Calls come from worker threads (`asyncio.to_thread`), so a lock makes sure two of them can't
    both load it; a load that fails is tried again on the next call.
    """

    def __init__(self, make_reranker: Callable[[], Reranker]) -> None:
        self._make_reranker = make_reranker
        self._reranker: Reranker | None = None
        self._lock = threading.Lock()

    def load(self) -> Reranker:
        """The reranker, created first if no call has created it yet."""
        with self._lock:
            if self._reranker is None:
                logger.info("loading the reranker model")
                self._reranker = self._make_reranker()
            return self._reranker

    def score(self, query: str, texts: list[str]) -> list[float]:
        return self.load().score(query, texts)


def create_reranker(settings: Settings) -> Reranker | None:
    """The reranker for searches, loaded on its first use, or None when `rerank` is off."""
    if not settings.rerank:
        return None
    return LazyReranker(partial(CrossEncoderReranker, settings.reranker_model))
