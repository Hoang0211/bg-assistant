import asyncio
import hashlib
import signal
import subprocess
import sys
from pathlib import Path

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app import cli
from app.chat.nodes.router import RouteChoice
from app.cli import _eval_settings, _parser, reindex
from app.config import Settings, get_settings
from app.db.models import Chunk, Game, Rulebook, RulebookStatus
from app.ingestion.elements import Element, ElementKind
from app.ingestion.embedder import FakeEmbedder
from app.ingestion.markdown_elements import empty_pages
from app.ingestion.parsers import FakeParser, LlmParser, UnreadPagesError
from app.llm.fake import FakeLLMProvider
from tests.helpers import DeletingParser, FailingParser, make_pdf

ELEMENTS = [Element(ElementKind.HEADING, "Setup", 1), Element(ElementKind.PARAGRAPH, "Roll.", 1)]


async def _add_rulebook(
    db_session: AsyncSession, tmp_path: Path, game: str, name: str, status: RulebookStatus
) -> Rulebook:
    (tmp_path / name).write_bytes(make_pdf(1))
    stored = await db_session.scalar(select(Game).where(Game.name == game))
    if stored is None:
        stored = Game(name=game)
        db_session.add(stored)
        await db_session.flush()
    rulebook = Rulebook(
        game_id=stored.id,
        filename=name,
        storage_path=name,
        page_count=1,
        sha256=hashlib.sha256(name.encode()).hexdigest(),
        status=status,
    )
    db_session.add(rulebook)
    await db_session.commit()
    return rulebook


async def test_reindex_ingests_every_rulebook_again(
    db_session: AsyncSession,
    sessionmaker: async_sessionmaker[AsyncSession],
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    await _add_rulebook(db_session, tmp_path, "Catan", "catan.pdf", RulebookStatus.READY)
    await _add_rulebook(db_session, tmp_path, "Azul", "azul.pdf", RulebookStatus.FAILED)

    failed = await reindex(sessionmaker, tmp_path, FakeParser(ELEMENTS), FakeEmbedder())

    statuses = (await db_session.scalars(select(Rulebook.status).order_by(Rulebook.id))).all()
    chunks = (await db_session.scalars(select(Chunk))).all()
    assert failed == 0
    assert statuses == [RulebookStatus.READY, RulebookStatus.READY]
    assert len(chunks) == 2
    assert capsys.readouterr().out.splitlines()[-1] == "reindexed 2 rulebooks, 0 not ready"


async def test_reindex_with_a_game_ingests_only_its_rulebooks(
    db_session: AsyncSession, sessionmaker: async_sessionmaker[AsyncSession], tmp_path: Path
) -> None:
    catan = await _add_rulebook(db_session, tmp_path, "Catan", "catan.pdf", RulebookStatus.FAILED)
    await _add_rulebook(db_session, tmp_path, "Azul", "azul.pdf", RulebookStatus.FAILED)
    parser = FakeParser(ELEMENTS)

    await reindex(sessionmaker, tmp_path, parser, FakeEmbedder(), game_id=catan.game_id)

    assert [path.name for path, _ in parser.calls] == ["catan.pdf"]


@pytest.mark.parametrize(
    ("markdown", "error", "lines"),
    [
        (
            None,
            RuntimeError("no key"),
            ["incomplete, pages not read: all", "  the parse stopped: no key"],
        ),
        (
            "<!-- page 1 -->\n\n<!-- page 2 -->\n\nRoll.\n\n<!-- page 3 -->\n",
            UnreadPagesError([1, 3]),
            ["incomplete, pages not read: 1, 3"],
        ),
        (
            "<!-- page 1 -->\n\nRoll.\n\n<!-- page 2 -->\n\nRoll.\n\n<!-- page 3 -->\n\nRoll.\n",
            RuntimeError("the database dropped"),
            ["failed: the database dropped"],
        ),
    ],
    ids=["nothing read", "pages left unread", "every page read"],
)
async def test_reindex_prints_why_a_rulebook_is_not_ready(
    db_session: AsyncSession,
    sessionmaker: async_sessionmaker[AsyncSession],
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
    markdown: str | None,
    error: Exception,
    lines: list[str],
) -> None:
    rulebook = await _add_rulebook(db_session, tmp_path, "Catan", "catan.pdf", RulebookStatus.READY)
    rulebook.page_count = 3
    rulebook.markdown = markdown
    await db_session.commit()

    failed = await reindex(sessionmaker, tmp_path, FailingParser(error), FakeEmbedder())

    assert failed == 1
    first, *rest = lines
    assert capsys.readouterr().out.splitlines() == [
        f"rulebook {rulebook.id} (catan.pdf): {first}",
        *rest,
        "reindexed 1 rulebooks, 1 not ready",
    ]


async def test_reindex_skips_a_rulebook_deleted_while_it_is_ingested(
    db_session: AsyncSession,
    sessionmaker: async_sessionmaker[AsyncSession],
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    rulebook = await _add_rulebook(db_session, tmp_path, "Catan", "catan.pdf", RulebookStatus.READY)
    parser = DeletingParser(sessionmaker, rulebook.id, FakeParser(ELEMENTS))

    failed = await reindex(sessionmaker, tmp_path, parser, FakeEmbedder())

    assert failed == 0
    assert capsys.readouterr().out.splitlines() == [
        f"rulebook {rulebook.id}: deleted, skipped",
        "reindexed 0 rulebooks, 0 not ready",
    ]


async def test_reindex_with_reparse_gives_the_parser_every_page_unread(
    db_session: AsyncSession, sessionmaker: async_sessionmaker[AsyncSession], tmp_path: Path
) -> None:
    rulebook = await _add_rulebook(db_session, tmp_path, "Catan", "catan.pdf", RulebookStatus.READY)
    rulebook.markdown = "<!-- page 1 -->\n\n# Setup\n"
    await db_session.commit()
    parser = FakeParser(ELEMENTS)

    await reindex(sessionmaker, tmp_path, parser, FakeEmbedder(), reparse=True)

    assert parser.calls == [(tmp_path / "catan.pdf", empty_pages(1))]


def test_parser_reads_the_game_option() -> None:
    assert _parser().parse_args(["reindex", "--game", "3"]).game == 3
    assert _parser().parse_args(["reindex"]).game is None


def test_parser_reads_the_eval_ingest_command() -> None:
    assert _parser().parse_args(["eval-ingest"]).command == "eval-ingest"


def test_parser_reads_the_eval_command() -> None:
    assert _parser().parse_args(["eval"]).command == "eval"


def test_parser_reads_the_eval_text_command() -> None:
    assert _parser().parse_args(["eval-text"]).command == "eval-text"


def test_parser_reads_the_eval_answers_command() -> None:
    assert _parser().parse_args(["eval-answers"]).command == "eval-answers"


def test_parser_reads_the_eval_routing_command() -> None:
    assert _parser().parse_args(["eval-routing"]).command == "eval-routing"


def test_parser_reads_the_eval_chat_command() -> None:
    assert _parser().parse_args(["eval-chat"]).command == "eval-chat"


def test_parser_reads_the_chat_command_and_its_conversation_option() -> None:
    assert _parser().parse_args(["chat", "--conversation", "3"]).conversation == 3
    assert _parser().parse_args(["chat"]).conversation is None


def test_parser_reads_the_reparse_option() -> None:
    assert _parser().parse_args(["reindex", "--reparse"]).reparse is True
    assert _parser().parse_args(["reindex"]).reparse is False
    assert _parser().parse_args(["eval-ingest", "--reparse"]).reparse is True
    assert _parser().parse_args(["eval-ingest"]).reparse is False


def test_eval_settings_point_at_the_eval_database() -> None:
    settings = Settings(
        database_url="postgresql+psycopg://bg:secret@localhost:5432/bg_assistant",
        eval_database_name="bg_assistant_eval",
    )

    eval_settings = _eval_settings(settings)

    assert eval_settings.database_url == (
        "postgresql+psycopg://bg:secret@localhost:5432/bg_assistant_eval"
    )


async def test_reindex_command_closes_the_parsers_provider(
    database_url: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    llm = FakeLLMProvider([])

    def parser(settings: Settings) -> LlmParser:
        return LlmParser(settings, llm)

    monkeypatch.setattr(cli, "LlmParser", parser)
    monkeypatch.setattr(cli, "BgeEmbedder", lambda model: FakeEmbedder())
    settings = Settings(database_url=database_url, upload_dir=tmp_path)

    # Game 0 doesn't exist, so nothing in the shared test database is ingested.
    await cli._reindex(settings, game_id=0, reparse=False)

    assert llm.closed


async def test_eval_routing_command_writes_the_report_and_closes_the_llm_provider(
    database_url: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    (tmp_path / "routing_messages.json").write_text(
        '{"messages": [{"id": "other-1", "message": "Hi!", "route": "other"}]}', encoding="utf-8"
    )
    llm = FakeLLMProvider([RouteChoice(route="other")])
    monkeypatch.setattr(cli, "create_llm_provider", lambda settings: llm)

    code = await cli._eval_routing(Settings(database_url=database_url, eval_dir=tmp_path))

    [report] = (tmp_path / "reports").glob("*-routing.md")
    assert code == 0
    assert "- Right: 1 of 1 (100%).\n" in report.read_text(encoding="utf-8")
    assert llm.closed


async def test_eval_chat_command_writes_the_report_and_the_answers_and_closes_the_llm_provider(
    database_url: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    eval_dir = tmp_path / "eval"
    eval_dir.mkdir()
    (eval_dir / "library.json").write_text('{"games": []}', encoding="utf-8")
    (eval_dir / "golden_questions.json").write_text('{"questions": []}', encoding="utf-8")
    (eval_dir / "chat_scenarios.json").write_text(
        '{"scenarios": [{"id": "hi", "message": "Hi!", "expect": "answer"}]}', encoding="utf-8"
    )
    llm = FakeLLMProvider([RouteChoice(route="other"), "Hello there!"])
    monkeypatch.setattr(cli, "create_llm_provider", lambda settings: llm)
    monkeypatch.setattr(cli, "BgeEmbedder", lambda model: FakeEmbedder())
    settings = Settings(
        database_url=database_url, eval_dir=eval_dir, eval_answers_dir=tmp_path / "answers"
    )

    code = await cli._eval_chat(settings)

    [report] = (eval_dir / "reports").glob("*-chat.md")
    [details] = (tmp_path / "answers").glob("*-chat.md")
    assert code == 0
    text = report.read_text(encoding="utf-8")
    assert "| all | 0 | 0 | 0 | 0 | 0 | 0 |\n" in text  # the scenario isn't a golden question
    assert "| hi | answer | answer | ✓ | – |\n" in text
    assert "Hello there!" in details.read_text(encoding="utf-8")
    assert llm.closed


def _no_input(prompt: str) -> str:
    raise EOFError


def _ctrl_c(prompt: str) -> str:
    """Ctrl+C at the prompt. If the signal doesn't stop input(), as asyncio.run's own handler
    doesn't, Windows then ends the input."""
    signal.raise_signal(signal.SIGINT)
    raise EOFError


async def test_chat_command_closes_the_llm_provider(
    database_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    llm = FakeLLMProvider([])
    monkeypatch.setattr(cli, "create_llm_provider", lambda settings: llm)

    code = await cli._chat(Settings(database_url=database_url), None, _no_input)

    assert code == 0
    assert llm.closed


def test_chat_command_ends_quietly_on_ctrl_c_at_the_prompt(database_url: str) -> None:
    # Run as main() runs it, so asyncio.run's Ctrl+C handler is in place.
    loop_factory = asyncio.SelectorEventLoop if sys.platform == "win32" else None
    chat = cli._chat(Settings(database_url=database_url), None, _ctrl_c)

    assert asyncio.run(chat, loop_factory=loop_factory) == 0


async def test_chat_command_fails_for_a_missing_conversation(
    database_url: str, capsys: pytest.CaptureFixture[str]
) -> None:
    code = await cli._chat(Settings(database_url=database_url), 0, _no_input)

    assert code == 1
    assert capsys.readouterr().out == "conversation 0 does not exist\n"


def test_main_ends_the_chat_quietly_on_ctrl_c_during_a_reply(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    async def replying(settings: Settings, conversation_id: int | None) -> int:
        signal.raise_signal(signal.SIGINT)
        await asyncio.sleep(10)  # cancelled by asyncio.run's Ctrl+C handler
        return 0

    monkeypatch.setattr(cli, "_chat", replying)

    assert cli.main(["chat"]) == 0
    assert capsys.readouterr().out == "\n"


def test_main_configures_tracing_from_the_settings(monkeypatch: pytest.MonkeyPatch) -> None:
    configured: list[Settings] = []

    async def chat(settings: Settings, conversation_id: int | None) -> int:
        return 0

    monkeypatch.setattr(cli, "configure_tracing", configured.append)
    monkeypatch.setattr(cli, "_chat", chat)

    cli.main(["chat"])

    assert configured == [get_settings()]


def test_cli_runs_as_a_module() -> None:
    result = subprocess.run(
        [sys.executable, "-m", "app.cli", "--help"], capture_output=True, text=True
    )

    assert result.returncode == 0
    assert "eval-ingest" in result.stdout
