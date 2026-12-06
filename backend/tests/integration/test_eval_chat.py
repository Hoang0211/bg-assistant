from langchain_core.messages import SystemMessage
from langgraph.checkpoint.memory import InMemorySaver
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.chat.graph import build_graph
from app.chat.nodes.router import RouteChoice
from app.chat.prompts import format_scope
from app.chat.state import Citation
from app.db.models import Chunk, Game, Rulebook
from app.evaluation.answers import Verdict
from app.evaluation.chat import (
    ChatCase,
    ChatJudgeReply,
    Search,
    chat_judge_prompt,
    chat_scope,
    check_case,
    run_chat,
)
from app.llm.base import ChatReply, StructuredCompletion, ToolCall, Usage
from app.llm.fake import FakeLLMProvider
from tests.helpers import add_game, add_rulebook, chat_context, tool_reply

QUESTION = "What happens on a 7?"
ANSWER = "Move the robber [Catan p. 3]."
EXCERPT = "[Catan (base game) › Rules, p. 3]\nOn a 7, move the robber."
GOLDEN = ChatCase("catan-1", QUESTION, "Catan", [], "answer", "The robber moves.", [])


async def _add_catan(db_session: AsyncSession) -> tuple[Game, Rulebook]:
    catan = await add_game(db_session, "Catan")
    rulebook = await add_rulebook(db_session, catan, chunks=["On a 7, move the robber."])
    return catan, rulebook


def _searching_llm(catan: Game, *after: object) -> FakeLLMProvider:
    """The rules route, a game lookup said aloud, one search of Catan, then the answer and
    whatever follows."""
    finding = ToolCall("call_0", "find_games", {"query": "catan"})
    return FakeLLMProvider(
        [
            StructuredCompletion(RouteChoice(route="rules_question"), True, Usage(10, 0, 1, 0)),
            ChatReply("Let me find the game.", True, Usage(0, 0, 0, 0), [finding]),
            tool_reply("search_rules", game_id=catan.id, expansion_ids=[], query="seven"),
            ChatReply(ANSWER, True, Usage(100, 50, 20, 5)),
            *after,  # type: ignore[list-item]
        ]
    )


async def test_chat_scope_sets_no_game_when_none_is_given(db_session: AsyncSession) -> None:
    assert await chat_scope(db_session, None, []) == (None, [])


async def test_chat_scope_sets_the_game_with_its_expansions_in_play(
    db_session: AsyncSession,
) -> None:
    catan = await add_game(db_session, "Catan")
    seafarers = await add_game(db_session, "Seafarers", base=catan)
    await add_game(db_session, "Cities & Knights", base=catan)

    assert await chat_scope(db_session, "Catan", ["Seafarers"]) == (catan.id, [seafarers.id])


async def test_run_chat_sets_the_game_and_returns_what_its_searches_found(
    db_session: AsyncSession, sessionmaker: async_sessionmaker[AsyncSession]
) -> None:
    catan, rulebook = await _add_catan(db_session)
    chunk_id = (
        await db_session.scalars(select(Chunk.id).where(Chunk.rulebook_id == rulebook.id))
    ).one()
    llm = _searching_llm(catan)

    run = await run_chat(
        build_graph(InMemorySaver()),
        chat_context(llm, sessionmaker),
        "t-1",
        QUESTION,
        catan.id,
        [],
    )

    assert SystemMessage(format_scope(catan, [])) in llm.chat_calls[0].messages
    assert (run.route, run.answer, run.question, run.lookups) == (
        "rules_question",
        ANSWER,
        None,
        2,
    )
    place = Citation(
        chunk_id=chunk_id,
        rulebook_id=rulebook.id,
        game_name="Catan",
        section_path="Rules",
        page_start=3,
        page_end=3,
    )
    assert run.searches == [Search("seven", EXCERPT, [place])]


async def test_check_case_grades_the_answer_with_the_excerpts_it_was_written_from(
    db_session: AsyncSession, sessionmaker: async_sessionmaker[AsyncSession]
) -> None:
    catan, _ = await _add_catan(db_session)
    reply = ChatJudgeReply(reason="Same fact.", verdict=Verdict.CORRECT, supported=True)
    llm = _searching_llm(catan, StructuredCompletion(reply, True, Usage(40, 0, 3, 0)))

    result = await check_case(
        db_session, build_graph(InMemorySaver()), chat_context(llm, sessionmaker), GOLDEN
    )

    assert (result.outcome, result.verdict, result.reason, result.supported) == (
        "answer",
        Verdict.CORRECT,
        "Same fact.",
        True,
    )
    assert result.usage == Usage(150, 50, 24, 5)
    assert llm.calls[-1].parts == [
        chat_judge_prompt(QUESTION, "The robber moves.", ANSWER, [EXCERPT])
    ]


async def test_check_case_counts_a_missing_verdict_as_wrong(
    db_session: AsyncSession, sessionmaker: async_sessionmaker[AsyncSession]
) -> None:
    catan, _ = await _add_catan(db_session)
    llm = _searching_llm(catan, StructuredCompletion(None, False, Usage(40, 0, 50, 50)))

    result = await check_case(
        db_session, build_graph(InMemorySaver()), chat_context(llm, sessionmaker), GOLDEN
    )

    assert (result.verdict, result.reason, result.supported) == (
        Verdict.WRONG,
        "no verdict: the judge's reply was cut off or refused",
        None,
    )


async def test_check_case_counts_a_question_instead_of_an_answer_as_wrong_without_judging(
    db_session: AsyncSession, sessionmaker: async_sessionmaker[AsyncSession]
) -> None:
    await add_game(db_session, "Catan")
    asking = tool_reply("ask_user", question="Which expansions?", options=[], multiple=True)
    llm = FakeLLMProvider([RouteChoice(route="rules_question"), asking])

    result = await check_case(
        db_session, build_graph(InMemorySaver()), chat_context(llm, sessionmaker), GOLDEN
    )

    assert (result.outcome, result.verdict, result.reason) == (
        "ask",
        Verdict.WRONG,
        "no answer: it asked 'Which expansions?'",
    )
    assert len(llm.calls) == 1  # the router's: no judge


async def test_check_case_counts_a_failed_run_as_wrong_without_judging(
    db_session: AsyncSession, sessionmaker: async_sessionmaker[AsyncSession]
) -> None:
    await add_game(db_session, "Catan")
    llm = FakeLLMProvider([RuntimeError("the network went away")])

    result = await check_case(
        db_session, build_graph(InMemorySaver()), chat_context(llm, sessionmaker), GOLDEN
    )

    assert (result.outcome, result.verdict, result.reason) == (
        "failed",
        Verdict.WRONG,
        "no answer: the run failed (the network went away)",
    )
    assert len(llm.calls) == 1  # the router's, which failed: no judge


async def test_check_case_leaves_a_case_without_a_reference_ungraded(
    db_session: AsyncSession, sessionmaker: async_sessionmaker[AsyncSession]
) -> None:
    case = ChatCase("ask-which-game", "How do I win?", None, [], "ask", None, [])
    asking = tool_reply("ask_user", question="Which game?", options=["Catan"], multiple=False)
    llm = FakeLLMProvider([RouteChoice(route="rules_question"), asking])

    result = await check_case(
        db_session, build_graph(InMemorySaver()), chat_context(llm, sessionmaker), case
    )

    assert (result.outcome, result.verdict, result.supported) == ("ask", None, None)
    assert len(llm.calls) == 1
