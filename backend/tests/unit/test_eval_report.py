from datetime import datetime

from app.config import Settings
from app.evaluation.metrics import Place
from app.evaluation.questions import GoldenQuestion
from app.evaluation.report import format_report
from app.evaluation.retrieval import QuestionResult, Scores


def _question(question_id: str, game: str, tags: list[str], part_count: int) -> GoldenQuestion:
    return GoldenQuestion(
        id=question_id,
        game=game,
        question="?",
        expected=[],
        phrases=[[f"part {index}"] for index in range(part_count)],
        answer="",
        tags=tags,
    )


def test_format_report_shows_the_scores_and_each_questions_top_results() -> None:
    settings = Settings(
        embedding_model="bge",
        vector_candidates=30,
        full_text_candidates=30,
        rrf_k=60,
        search_results=2,
    )
    results = [
        QuestionResult(
            question=_question("q-1", "Base", ["table"], part_count=2),
            places=[Place("a.pdf", 1, 1), Place("a.pdf", 2, 3)],
            by_phrase=Scores(hits=[False, True], recall=0.5, reciprocal_rank=0.5, ndcg=0.6),
            by_page=Scores(hits=[True, True], recall=1.0, reciprocal_rank=1.0, ndcg=1.0),
            parts_found=1,
            unmatched_phrases=[],
        ),
        QuestionResult(
            question=_question("q-2", "Expansion", [], part_count=1),
            places=[Place("b.pdf", 4, 4)],
            by_phrase=Scores(hits=[False], recall=0.0, reciprocal_rank=0.0, ndcg=0.0),
            by_page=Scores(hits=[False], recall=0.0, reciprocal_rank=0.0, ndcg=0.0),
            parts_found=0,
            unmatched_phrases=["part 0"],
        ),
    ]

    report = format_report(results, 12, settings, datetime(2026, 11, 15, 9, 5))

    assert report == (
        "# Retrieval eval: 2026-11-15 09:05\n"
        "\n"
        "- Hybrid search: vector 30, full text 30, RRF k = 60\n"
        "- Search: hybrid search's top 2\n"
        "- Embedding model: bge\n"
        "- Scored: each search's top 2\n"
        "- Chunks in the eval database: 12\n"
        "- By phrase, a hit is a chunk containing one of the answer's phrases, and Recall@k is the"
        " share of the answer's parts found.\n"
        "- By page, a hit is a chunk from an expected rulebook covering an expected page, even if"
        " it's about something else, so a rulebook printed on one page makes all its chunks hits;"
        " Recall@k is 1 if any result is a hit.\n"
        "\n"
        "| Questions | Count | Recall@2 | MRR | nDCG@2 | Page Recall@2 | Page MRR | Page nDCG@2 |\n"
        "| --- | --: | --: | --: | --: | --: | --: | --: |\n"
        "| all | 2 | 0.25 | 0.25 | 0.30 | 0.50 | 0.50 | 0.50 |\n"
        "| Base | 1 | 0.50 | 0.50 | 0.60 | 1.00 | 1.00 | 1.00 |\n"
        "| Expansion | 1 | 0.00 | 0.00 | 0.00 | 0.00 | 0.00 | 0.00 |\n"
        "| table | 1 | 0.50 | 0.50 | 0.60 | 1.00 | 1.00 | 1.00 |\n"
        "\n"
        "## Questions\n"
        "\n"
        "| Question | Parts found | First hit | First page hit"
        " | Top 2 (✓ = phrase hit, ○ = page hit only) |\n"
        "| --- | --: | --: | --: | --- |\n"
        "| q-1 | 1/2 | 2 | 1 | a.pdf p. 1 ○, a.pdf pp. 2–3 ✓ |\n"
        "| q-2 | 0/1 | – | – | b.pdf p. 4 |\n"
        "\n"
        "## Phrases no chunk contains\n"
        "\n"
        "- q-2: part 0\n"
    )


def test_format_report_says_when_every_phrase_is_in_a_chunk() -> None:
    result = QuestionResult(
        question=_question("q-1", "Base", [], part_count=1),
        places=[],
        by_phrase=Scores(hits=[], recall=0.0, reciprocal_rank=0.0, ndcg=0.0),
        by_page=Scores(hits=[], recall=0.0, reciprocal_rank=0.0, ndcg=0.0),
        parts_found=0,
        unmatched_phrases=[],
    )

    report = format_report([result], 0, Settings(), datetime(2026, 11, 15, 9, 5))

    assert report.endswith("## Phrases no chunk contains\n\nNone.\n")
