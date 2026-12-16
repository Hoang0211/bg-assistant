"""The retrieval eval's Markdown report."""

from datetime import datetime

from app.config import Settings
from app.evaluation.metrics import Place
from app.evaluation.retrieval import QuestionResult, Scores
from app.retrieval.search import describe_search


def _means(scores: list[Scores]) -> str:
    count = len(scores)
    mean_recall = sum(score.recall for score in scores) / count
    mrr = sum(score.reciprocal_rank for score in scores) / count
    mean_ndcg = sum(score.ndcg for score in scores) / count
    return f"{mean_recall:.2f} | {mrr:.2f} | {mean_ndcg:.2f}"


def _score_row(label: str, results: list[QuestionResult]) -> str:
    by_phrase = _means([result.by_phrase for result in results])
    by_page = _means([result.by_page for result in results])
    return f"| {label} | {len(results)} | {by_phrase} | {by_page} |"


def _first_hit(hits: list[bool]) -> str:
    return next((str(rank) for rank, hit in enumerate(hits, start=1) if hit), "–")


def _place(place: Place, phrase_hit: bool, page_hit: bool) -> str:
    pages = (
        f"p. {place.page_start}"
        if place.page_start == place.page_end
        else f"pp. {place.page_start}–{place.page_end}"
    )
    mark = " ✓" if phrase_hit else " ○" if page_hit else ""
    return f"{place.file} {pages}{mark}"


def _top(result: QuestionResult) -> str:
    return ", ".join(
        _place(place, phrase_hit, page_hit)
        for place, phrase_hit, page_hit in zip(
            result.places, result.by_phrase.hits, result.by_page.hits, strict=True
        )
    )


def _question_row(result: QuestionResult) -> str:
    parts = f"{result.parts_found}/{len(result.question.phrases)}"
    first_hits = f"{_first_hit(result.by_phrase.hits)} | {_first_hit(result.by_page.hits)}"
    return f"| {result.question.id} | {parts} | {first_hits} | {_top(result)} |"


def format_report(
    results: list[QuestionResult], chunk_count: int, settings: Settings, now: datetime
) -> str:
    """Scores for all questions, each game and each tag, then each question's top results and
    the phrases no chunk contains."""
    k = settings.search_results
    games = list(dict.fromkeys(result.question.game for result in results))  # in question order
    tags = sorted({tag for result in results for tag in result.question.tags})
    unmatched = [
        f"- {result.question.id}: {phrase}"
        for result in results
        for phrase in result.unmatched_phrases
    ]
    lines = [
        f"# Retrieval eval: {now:%Y-%m-%d %H:%M}",
        "",
        f"- Hybrid search: vector {settings.vector_candidates}, full text "
        f"{settings.full_text_candidates}, RRF k = {settings.rrf_k}",
        f"- Search: {describe_search(settings)}",
        f"- Embedding model: {settings.embedding_model}",
        f"- Scored: each search's top {k}",
        f"- Chunks in the eval database: {chunk_count}",
        "- By phrase, a hit is a chunk containing one of the answer's phrases, and Recall@k is the"
        " share of the answer's parts found.",
        "- By page, a hit is a chunk from an expected rulebook covering an expected page, even if"
        " it's about something else, so a rulebook printed on one page makes all its chunks hits;"
        " Recall@k is 1 if any result is a hit.",
        "",
        f"| Questions | Count | Recall@{k} | MRR | nDCG@{k} "
        f"| Page Recall@{k} | Page MRR | Page nDCG@{k} |",
        "| --- | --: | --: | --: | --: | --: | --: | --: |",
        _score_row("all", results),
        *[_score_row(game, [r for r in results if r.question.game == game]) for game in games],
        *[_score_row(tag, [r for r in results if tag in r.question.tags]) for tag in tags],
        "",
        "## Questions",
        "",
        f"| Question | Parts found | First hit | First page hit "
        f"| Top {k} (✓ = phrase hit, ○ = page hit only) |",
        "| --- | --: | --: | --: | --- |",
        *[_question_row(result) for result in results],
        "",
        "## Phrases no chunk contains",
        "",
        *(unmatched or ["None."]),
    ]
    return "\n".join(lines) + "\n"
