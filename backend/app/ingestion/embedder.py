import logging
import math
import random
import threading
from collections.abc import Callable
from typing import Protocol

from app.db.models import EMBEDDING_DIMENSION

logger = logging.getLogger(__name__)

# BGE expects this before a search query, but not before the passages being searched.
QUERY_PREFIX = "Represent this sentence for searching relevant passages: "


class Embedder(Protocol):
    def count_tokens(self, text: str) -> int: ...

    def embed_documents(self, texts: list[str]) -> list[list[float]]: ...

    def embed_query(self, text: str) -> list[float]: ...


class FakeEmbedder:
    """Counts words and returns a fixed unit vector per text, so tests don't load the model."""

    def count_tokens(self, text: str) -> int:
        return len(text.split())

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        return [self._vector(text) for text in texts]

    def embed_query(self, text: str) -> list[float]:
        return self._vector(text)

    def _vector(self, text: str) -> list[float]:
        generator = random.Random(text)
        vector = [generator.gauss(0, 1) for _ in range(EMBEDDING_DIMENSION)]
        length = math.sqrt(sum(value * value for value in vector))
        return [value / length for value in vector]


class BgeEmbedder:
    """Embeds text with a BGE model, loaded once when created."""

    def __init__(self, model_name: str) -> None:
        # Imported here because it loads PyTorch (about 10 s), and only ingestion needs it.
        from sentence_transformers import SentenceTransformer

        self._model = SentenceTransformer(model_name)

    def count_tokens(self, text: str) -> int:
        # verbose=False: counting a long section before it's split would warn that it's over 512.
        tokens = self._model.tokenizer(text, add_special_tokens=False, verbose=False)
        return len(tokens["input_ids"])

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        vectors: list[list[float]] = self._model.encode(texts, normalize_embeddings=True).tolist()
        return vectors

    def embed_query(self, text: str) -> list[float]:
        vector: list[float] = self._model.encode(
            QUERY_PREFIX + text, normalize_embeddings=True
        ).tolist()
        return vector


class LazyEmbedder:
    """An embedder created on its first use, so starting the app doesn't wait for the model.

    The app shares one between the ingestion worker and the chat, so the model loads once. Calls
    come from worker threads (`asyncio.to_thread`), so a lock makes sure two of them can't both
    load it; a load that fails is tried again on the next call.
    """

    def __init__(self, make_embedder: Callable[[], Embedder]) -> None:
        self._make_embedder = make_embedder
        self._embedder: Embedder | None = None
        self._lock = threading.Lock()

    def load(self) -> Embedder:
        """The embedder, created first if no call has created it yet."""
        with self._lock:
            if self._embedder is None:
                logger.info("loading the embedding model")
                self._embedder = self._make_embedder()
            return self._embedder

    def count_tokens(self, text: str) -> int:
        return self.load().count_tokens(text)

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        return self.load().embed_documents(texts)

    def embed_query(self, text: str) -> list[float]:
        return self.load().embed_query(text)
