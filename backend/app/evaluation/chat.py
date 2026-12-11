"""The chat eval: send each golden question and each scenario through the chat graph as a new
conversation's first message, then grade the answer and check what the run did."""

import logging
import re
from collections.abc import Sequence
from dataclasses import dataclass, replace
from datetime import datetime
from pathlib import Path
from typing import Literal

from langchain_core.messages import AIMessage, HumanMessage, ToolMessage
from langchain_core.runnables import RunnableConfig
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.chat.graph import ChatGraph
from app.chat.prompts import WEB_QUESTION
from app.chat.state import ChatContext, ChatState, Citation, Route
from app.chat.tools import LOOKUPS, SEARCH_RULES
from app.config import Settings
from app.db.models import Game
from app.evaluation.answers import JUDGE_INSTRUCTIONS, Verdict, judge_prompt
from app.evaluation.library import Library, LibraryGame
from app.evaluation.questions import GoldenQuestion
from app.evaluation.usage import UsageMeter, add_usage
from app.llm.base import LLMProvider, StructuredCompletion, Usage
from app.retrieval.search import describe_search

logger = logging.getLogger(__name__)

# What a run ended with: an answer, a question to the user (a web search offered after an answer
# being one), or a failure.
Outcome = Literal["answer", "ask", "offer_web", "failed"]
Expected = Literal["answer", "ask", "offer_web"]


class Scenario(BaseModel):
    id: str
    message: str
    game: str | None = None  # the game the chat is set to, as the UI's selector sets it
    expansions: list[str] = []  # its expansions in play
    expect: Expected
    answer: str | None = None  # what the rulebook covers, when the answer is graded


class Scenarios(BaseModel):
    scenarios: list[Scenario]


def read_scenarios(path: Path) -> list[Scenario]:
    return Scenarios.model_validate_json(path.read_text(encoding="utf-8")).scenarios


@dataclass(frozen=True)
class ChatCase:
    """A conversation's first message, the game it's set to and what the run should do."""

    id: str
    message: str
    game: str | None
    expansions: list[str]
    expect: Expected
    reference: str | None  # the answer to grade against; None for no grade
    tags: list[str]


def _family(library: Library, name: str) -> LibraryGame:
    """The base game whose family (itself and its expansions) has a game of this name."""
    return next(
        game
        for game in library.games
        if name in [game.name, *(expansion.name for expansion in game.expansions)]
    )


def golden_case(question: GoldenQuestion, library: Library) -> ChatCase:
    """A golden question asked in a chat set to its game's base game with every expansion in
    play: the golden answers cover the whole family, as the retrieval eval searches it, and the
    agent has no reason to ask which expansions first."""
    family = _family(library, question.game)
    expansions = [expansion.name for expansion in family.expansions]
    return ChatCase(
        question.id,
        question.question,
        family.name,
        expansions,
        "answer",
        question.answer,
        question.tags,
    )


def scenario_case(scenario: Scenario) -> ChatCase:
    return ChatCase(
        scenario.id,
        scenario.message,
        scenario.game,
        scenario.expansions,
        scenario.expect,
        scenario.answer,
        [],
    )


async def chat_scope(
    session: AsyncSession, game_name: str | None, expansion_names: Sequence[str]
) -> tuple[int | None, list[int]]:
    """The ids of the game and expansions a chat is set to, from their names."""
    if game_name is None:
        return None, []
    names = [game_name, *expansion_names]
    rows = await session.execute(select(Game.name, Game.id).where(Game.name.in_(names)))
    ids = {name: id_ for name, id_ in rows}
    return ids[game_name], [ids[name] for name in expansion_names]


@dataclass(frozen=True)
class Search:
    """One search_rules call: the agent's query, the excerpts as it read them, and their places."""

    query: str
    text: str
    citations: list[Citation]


@dataclass(frozen=True)
class ChatRun:
    """What one run of the graph did, read from the conversation's state after it."""

    route: Route | None
    answer: str  # the last reply's text; empty when the run asked without answering, or failed
    question: str | None  # the question the run stopped on
    lookups: int  # the agent's game lookups and searches
    searches: list[Search]
    error: str | None
    usage: Usage

    @property
    def excerpts(self) -> list[str]:
        return [search.text for search in self.searches]

    @property
    def citations(self) -> list[Citation]:
        """The excerpts' places, which the answer's page citations should point to."""
        return [citation for search in self.searches for citation in search.citations]


_LOOKUP_NAMES = {tool.name for tool in LOOKUPS}


async def run_chat(
    graph: ChatGraph,
    context: ChatContext,
    thread_id: str,
    message: str,
    game_id: int | None,
    expansion_ids: list[int],
) -> ChatRun:
    """Send the message as a new conversation's first, set to the game if one is given."""
    meter = UsageMeter(context.llm)
    config: RunnableConfig = {"configurable": {"thread_id": thread_id}}
    run: ChatState = {"messages": [HumanMessage(message)]}
    if game_id is not None:
        run["game_id"] = game_id
        run["expansion_ids"] = expansion_ids
    try:
        await graph.ainvoke(run, config, context=replace(context, llm=meter))
    except Exception as error:
        logger.exception("the run of %s failed", thread_id)
        return ChatRun(None, "", None, 0, [], str(error) or type(error).__name__, meter.usage)
    state = await graph.aget_state(config)
    messages = state.values["messages"]
    replies = [m for m in messages if isinstance(m, AIMessage)]
    calls = [call for m in replies for call in m.tool_calls]
    queries = {
        call["id"]: call["args"]["query"] for call in calls if call["name"] == SEARCH_RULES.name
    }
    searches = [
        Search(queries[m.tool_call_id], m.text, list(m.artifact or []))
        for m in messages
        if isinstance(m, ToolMessage) and m.name == SEARCH_RULES.name
    ]
    return ChatRun(
        route=state.values.get("route"),
        answer=next((m.text for m in reversed(replies) if m.text), ""),
        question=state.interrupts[0].value["question"] if state.interrupts else None,
        lookups=sum(call["name"] in _LOOKUP_NAMES for call in calls),
        searches=searches,
        error=None,
        usage=meter.usage,
    )


def outcome(run: ChatRun) -> Outcome:
    if run.error is not None:
        return "failed"
    if run.question == WEB_QUESTION:
        return "offer_web"
    if run.question is not None:
        return "ask"
    return "answer"


# A page citation as the rules agent writes it: [Catan p. 12] or [Seafarers pp. 6–7].
_CITATION = re.compile(r"\[([^\[\]]+?) pp?\. (\d+)(?:[–-](\d+))?\]")


def count_citations(answer: str) -> int:
    return len(_CITATION.findall(answer))


def citations_outside(answer: str, citations: Sequence[Citation]) -> list[str]:
    """The answer's page citations that no excerpt the agent found covers: a game it didn't
    search, or pages none of that game's excerpts is on."""
    outside = []
    for cited in _CITATION.finditer(answer):
        game = cited[1].strip().casefold()
        start = int(cited[2])
        end = int(cited[3] or start)
        if not any(
            excerpt["game_name"].casefold() == game
            and excerpt["page_start"] <= end
            and start <= excerpt["page_end"]
            for excerpt in citations
        ):
            outside.append(cited[0])
    return outside


class ChatJudgeReply(BaseModel):
    """The judge's reply. The reason comes first, so the model decides after explaining."""

    reason: str
    verdict: Verdict
    supported: bool


CHAT_JUDGE_INSTRUCTIONS = f"""{JUDGE_INSTRUCTIONS}

The rulebook excerpts the answer was written from come after it. Also say whether it's \
supported: true when every rule it states is in those excerpts, false when it states any rule \
they don't contain. Saying what the excerpts don't cover isn't a rule. Wording and page \
citations don't matter for this."""


def chat_judge_prompt(question: str, reference: str, answer: str, excerpts: Sequence[str]) -> str:
    found = "\n\n".join(excerpts) or "None: it searched nothing."
    return f"{judge_prompt(question, reference, answer)}\n\nRulebook excerpts:\n\n{found}"


async def judge_chat_answer(
    llm: LLMProvider,
    settings: Settings,
    question: str,
    reference: str,
    answer: str,
    excerpts: Sequence[str],
) -> StructuredCompletion[ChatJudgeReply]:
    """The judge model's reason, verdict and whether the excerpts support the answer."""
    return await llm.complete_structured(
        settings.judge_model,
        CHAT_JUDGE_INSTRUCTIONS,
        [chat_judge_prompt(question, reference, answer, excerpts)],
        ChatJudgeReply,
        settings.judge_max_output_tokens,
        settings.judge_reasoning_effort,
    )


@dataclass(frozen=True)
class ChatResult:
    case: ChatCase
    run: ChatRun
    outcome: Outcome
    verdict: Verdict | None  # None for a case with nothing to grade against
    reason: str  # the judge's, or why there's no verdict
    supported: bool | None  # None when the judge didn't read an answer
    usage: Usage  # the run's and the judge's


def _no_answer(run: ChatRun) -> str:
    """Why a run has no answer: a run that ends without a question or a failure always has one,
    since an empty reply is replaced by the fallback reply."""
    if run.error is not None:
        return f"no answer: the run failed ({run.error})"
    return f"no answer: it asked {run.question!r}"


async def check_case(
    session: AsyncSession, graph: ChatGraph, context: ChatContext, case: ChatCase
) -> ChatResult:
    """Run the case's message in a new conversation, then grade the answer if it has a
    reference; an answer missing or a verdict cut off counts as wrong."""
    game_id, expansion_ids = await chat_scope(session, case.game, case.expansions)
    run = await run_chat(graph, context, case.id, case.message, game_id, expansion_ids)
    got = outcome(run)
    if case.reference is None:
        return ChatResult(case, run, got, None, "", None, run.usage)
    if not run.answer:
        return ChatResult(case, run, got, Verdict.WRONG, _no_answer(run), None, run.usage)
    judged = await judge_chat_answer(
        context.llm, context.settings, case.message, case.reference, run.answer, run.excerpts
    )
    usage = add_usage(run.usage, judged.usage)
    if judged.value is None:
        logger.warning("%s's verdict was cut off or refused", case.id)
        reason = "no verdict: the judge's reply was cut off or refused"
        return ChatResult(case, run, got, Verdict.WRONG, reason, None, usage)
    reply = judged.value
    return ChatResult(case, run, got, reply.verdict, reply.reason, reply.supported, usage)


def total_usage(results: Sequence[ChatResult]) -> Usage:
    usage = Usage(0, 0, 0, 0)
    for result in results:
        usage = add_usage(usage, result.usage)
    return usage


def _count_row(label: str, results: list[ChatResult]) -> str:
    counts = " | ".join(str(sum(r.verdict == verdict for r in results)) for verdict in Verdict)
    supported = sum(r.supported is True for r in results)
    offered = sum(r.outcome == "offer_web" for r in results)
    return f"| {label} | {len(results)} | {counts} | {supported} | {offered} |"


_DID = {
    "answer": "answered",
    "ask": "asked",
    "offer_web": "answered, offered a web search",
    "failed": "failed",
}


def _mark(value: bool | None) -> str:
    return "–" if value is None else "yes" if value else "no"


def _question_row(result: ChatResult) -> str:
    answer = result.run.answer
    outside = len(citations_outside(answer, result.run.citations))
    return (
        f"| {result.case.id} | {result.verdict} | {_mark(result.supported)} |"
        f" {result.run.lookups} | {count_citations(answer)} | {outside} |"
        f" {result.run.route or '–'} | {_DID[result.outcome]} |"
    )


def _scenario_row(result: ChatResult) -> str:
    case = result.case
    passed = "✓" if result.outcome == case.expect else "✗"
    verdict = result.verdict or "–"
    return f"| {case.id} | {case.expect} | {result.outcome} | {passed} | {verdict} |"


def format_chat_report(
    golden: list[ChatResult], scenarios: list[ChatResult], settings: Settings, now: datetime
) -> str:
    """The golden questions' verdicts for all, each game and each tag, then each question's
    verdict and what the run did, then whether each scenario did what it should."""
    games = list(dict.fromkeys(r.case.game for r in golden if r.case.game))  # in question order
    tags = sorted({tag for r in golden for tag in r.case.tags})
    usage = total_usage([*golden, *scenarios])
    lines = [
        f"# Chat eval: {now:%Y-%m-%d %H:%M}",
        "",
        "- Each golden question is a new conversation's first message, in a chat set to its"
        " game's base game with every expansion in play, the rulebooks its answer was written"
        " from.",
        f"- Router {settings.fast_model}, rules agent {settings.chat_model}; {settings.judge_model}"
        " grades the answer against the golden answer, and whether the excerpts the agent found"
        " support it.",
        f"- Each search: {describe_search(settings)}.",
        "- Cited: the answer's page citations. Outside: those no excerpt the agent found covers.",
        "- The answers quote the rulebooks, so they're kept out of this report.",
        f"- Tokens: {usage.input_tokens} in ({usage.cached_tokens} cached), {usage.output_tokens}"
        " out.",
        "",
        "| Questions | Count | Correct | Partial | Wrong | Supported | Web search offered |",
        "| --- | --: | --: | --: | --: | --: | --: |",
        _count_row("all", golden),
        *[_count_row(game, [r for r in golden if r.case.game == game]) for game in games],
        *[_count_row(tag, [r for r in golden if tag in r.case.tags]) for tag in tags],
        "",
        "## Questions",
        "",
        "| Question | Verdict | Supported | Lookups | Cited | Outside | Route | Did |",
        "| --- | --- | --- | --: | --: | --: | --- | --- |",
        *[_question_row(result) for result in golden],
        "",
        "## Scenarios",
        "",
        "| Scenario | Expected | Got | Passed | Verdict |",
        "| --- | --- | --- | --- | --- |",
        *[_scenario_row(result) for result in scenarios],
    ]
    return "\n".join(lines) + "\n"


def _grade(result: ChatResult) -> str:
    if result.verdict is None:
        return "**Not graded.**"
    return f"**{result.verdict}.** {result.reason} Supported: {_mark(result.supported)}."


def _place(citation: Citation) -> str:
    start, end = citation["page_start"], citation["page_end"]
    pages = f"p. {start}" if start == end else f"pp. {start}–{end}"
    return (
        f"{citation['game_name']} › {citation['section_path']}, {pages}"
        f" (chunk {citation['chunk_id']})"
    )


def _searches(run: ChatRun) -> list[str]:
    """Each search's query, then the places of the chunks it found, best first, so a miss shows
    whether the search didn't find the answer or the agent didn't use it."""
    if not run.searches:
        return ["**Searches:** none"]
    lines = ["**Searches:**", ""]
    for number, search in enumerate(run.searches, start=1):
        lines.append(f'{number}. "{search.query}"')
        lines += [f"   - {_place(citation)}" for citation in search.citations] or ["   - nothing"]
    return lines


def format_chat_details(results: list[ChatResult], now: datetime) -> str:
    """Every case's message, answer, verdict and reason in full, for reading by hand; not
    committed."""
    lines = [f"# Chat eval details: {now:%Y-%m-%d %H:%M}"]
    for result in results:
        case, run = result.case, result.run
        asked = f" It asked: {run.question}" if run.question else ""
        outside = ", ".join(citations_outside(run.answer, run.citations)) or "none"
        lines += [
            "",
            f"## {case.id}",
            "",
            f"**Message:** {case.message}",
            "",
            f"**Reference:** {case.reference or '–'}",
            "",
            f"**Route:** {run.route or '–'}",
            "",
            f"**Did:** {_DID[result.outcome]}, expected {case.expect}.{asked}",
            "",
            *_searches(run),
            "",
            f"**Citations outside the excerpts:** {outside}",
            "",
            _grade(result),
            "",
            run.answer or "(no answer)",
        ]
    return "\n".join(lines) + "\n"
