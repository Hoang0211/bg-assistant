from dataclasses import replace
from datetime import datetime
from pathlib import Path

import pytest
from langgraph.checkpoint.memory import InMemorySaver

from app.chat.graph import build_graph
from app.chat.nodes.router import RouteChoice
from app.chat.prompts import WEB_QUESTION
from app.chat.state import Citation, Route
from app.config import Settings
from app.evaluation.answers import Verdict, judge_prompt
from app.evaluation.chat import (
    CHAT_JUDGE_INSTRUCTIONS,
    ChatCase,
    ChatJudgeReply,
    ChatResult,
    ChatRun,
    Outcome,
    Scenario,
    Search,
    chat_judge_prompt,
    citations_outside,
    count_citations,
    format_chat_details,
    format_chat_report,
    golden_case,
    judge_chat_answer,
    outcome,
    read_scenarios,
    run_chat,
    scenario_case,
    total_usage,
)
from app.evaluation.library import Library, LibraryExpansion, LibraryGame, read_library
from app.evaluation.questions import ExpectedPlace, GoldenQuestion
from app.evaluation.usage import NO_USAGE
from app.llm.base import ChatReply, StructuredCompletion, ToolCall, Usage
from app.llm.fake import FakeLLMProvider
from tests.helpers import chat_context, tool_reply

NOW = datetime(2026, 12, 3, 17, 5)

SETTINGS = Settings(
    fast_model="fast",
    chat_model="chat",
    judge_model="judge",
    judge_reasoning_effort="none",
    judge_max_output_tokens=50,
    search_results=5,
)

QUESTION = GoldenQuestion(
    id="catan-1",
    game="Catan",
    question="What happens on a 7?",
    expected=[ExpectedPlace(file="Catan.pdf", pages=[9])],
    phrases=[["the robber"]],
    answer="The robber moves.",
    tags=["table"],
)

LIBRARY = Library(
    games=[
        LibraryGame(
            name="Catan",
            rulebooks=[],
            expansions=[
                LibraryExpansion(name="Seafarers", rulebooks=[]),
                LibraryExpansion(name="Cities & Knights", rulebooks=[]),
            ],
        ),
        LibraryGame(name="Splendor", rulebooks=[], expansions=[]),
    ]
)

GOLDEN = ChatCase(
    "catan-1",
    "What happens on a 7?",
    "Catan",
    ["Seafarers", "Cities & Knights"],
    "answer",
    "The robber moves.",
    ["table"],
)
SCENARIO = ChatCase("ask-which-game", "How do I win?", None, [], "ask", None, [])


def _citation(game: str, start: int, end: int) -> Citation:
    return Citation(
        chunk_id=1,
        rulebook_id=1,
        game_name=game,
        section_path="Robber",
        page_start=start,
        page_end=end,
    )


ROBBER = _citation("Catan", 9, 9)
ROBBER_SEARCH = Search("robber", "[Catan (base game) › Robber, p. 9]\nMove it.", [ROBBER])


def _run(
    answer: str = "",
    question: str | None = None,
    error: str | None = None,
    searches: list[Search] | None = None,
    route: Route = "rules_question",
    lookups: int = 1,
) -> ChatRun:
    return ChatRun(route, answer, question, lookups, searches or [], error, NO_USAGE)


def _result(
    case: ChatCase,
    run: ChatRun,
    verdict: Verdict | None,
    supported: bool | None,
    usage: Usage = NO_USAGE,
) -> ChatResult:
    return ChatResult(case, run, outcome(run), verdict, "Reason.", supported, usage)


def test_read_scenarios_reads_each_scenario(tmp_path: Path) -> None:
    path = tmp_path / "scenarios.json"
    path.write_text(
        '{"about": "ignored", "scenarios": [{"id": "ask-1", "message": "How do I win?",'
        ' "expect": "ask"}, {"id": "web-1", "message": "Any tournament rules?", "game": "Catan",'
        ' "expansions": ["Seafarers"], "expect": "offer_web", "answer": "None given."}]}',
        encoding="utf-8",
    )

    assert read_scenarios(path) == [
        Scenario(id="ask-1", message="How do I win?", expect="ask"),
        Scenario(
            id="web-1",
            message="Any tournament rules?",
            game="Catan",
            expansions=["Seafarers"],
            expect="offer_web",
            answer="None given.",
        ),
    ]


def test_chat_scenarios_name_games_in_the_library_with_unique_ids() -> None:
    scenarios = read_scenarios(Path("eval/chat_scenarios.json"))
    library = read_library(Path("eval/library.json"))
    names = {game.name for game in library.games}
    expansions = {expansion.name for game in library.games for expansion in game.expansions}

    assert len({scenario.id for scenario in scenarios}) == len(scenarios)
    assert {scenario.game for scenario in scenarios} - {None} <= names
    assert {name for scenario in scenarios for name in scenario.expansions} <= expansions


def test_golden_case_asks_the_question_with_its_games_family_in_play_and_grades_it() -> None:
    assert golden_case(QUESTION, LIBRARY) == GOLDEN


def test_golden_case_asks_an_expansions_question_in_its_base_games_family() -> None:
    question = QUESTION.model_copy(update={"id": "seafarers-1", "game": "Seafarers"})

    assert golden_case(question, LIBRARY) == replace(GOLDEN, id="seafarers-1")


def test_golden_case_sets_a_game_without_expansions_alone() -> None:
    question = QUESTION.model_copy(update={"id": "splendor-1", "game": "Splendor"})

    assert golden_case(question, LIBRARY) == replace(
        GOLDEN, id="splendor-1", game="Splendor", expansions=[]
    )


def test_scenario_case_keeps_the_scenarios_game_and_expectation() -> None:
    scenario = Scenario(
        id="web-1",
        message="Any tournament rules?",
        game="Catan",
        expansions=["Seafarers"],
        expect="offer_web",
        answer="None given.",
    )

    assert scenario_case(scenario) == ChatCase(
        "web-1", "Any tournament rules?", "Catan", ["Seafarers"], "offer_web", "None given.", []
    )


async def test_run_chat_returns_the_reply_and_the_tokens_every_call_used() -> None:
    llm = FakeLLMProvider(
        [
            StructuredCompletion(RouteChoice(route="other"), True, Usage(10, 0, 2, 0)),
            ChatReply("Hello there!", True, Usage(20, 5, 3, 1)),
        ]
    )

    run = await run_chat(build_graph(InMemorySaver()), chat_context(llm), "t-1", "Hi!", None, [])

    assert run == ChatRun("other", "Hello there!", None, 0, [], None, Usage(30, 5, 5, 1))


async def test_run_chat_returns_the_question_the_run_stopped_on() -> None:
    llm = FakeLLMProvider(
        [
            RouteChoice(route="rules_question"),
            tool_reply("ask_user", question="Which game?", options=["Catan"], multiple=False),
        ]
    )

    run = await run_chat(
        build_graph(InMemorySaver()), chat_context(llm), "t-1", "How do I win?", None, []
    )

    assert run == ChatRun("rules_question", "", "Which game?", 0, [], None, NO_USAGE)


async def test_run_chat_keeps_the_answer_given_with_a_web_search_offer() -> None:
    offer = ToolCall("call_1", "offer_web_search", {"query": "Catan tournament rules"})
    llm = FakeLLMProvider(
        [
            RouteChoice(route="rules_question"),
            ChatReply("The rulebook has no tournament rules.", True, NO_USAGE, [offer]),
        ]
    )

    run = await run_chat(
        build_graph(InMemorySaver()), chat_context(llm), "t-1", "Tournament rules?", None, []
    )

    assert (run.answer, run.question) == ("The rulebook has no tournament rules.", WEB_QUESTION)


async def test_run_chat_returns_the_error_when_the_run_fails(
    caplog: pytest.LogCaptureFixture,
) -> None:
    llm = FakeLLMProvider([RuntimeError("the network went away")])

    run = await run_chat(build_graph(InMemorySaver()), chat_context(llm), "t-1", "Hi!", None, [])

    assert run == ChatRun(None, "", None, 0, [], "the network went away", NO_USAGE)
    assert "the run of t-1 failed" in caplog.text


@pytest.mark.parametrize(
    ("run", "expected"),
    [
        (_run(error="boom"), "failed"),
        (_run("Not covered.", WEB_QUESTION), "offer_web"),
        (_run(question="Which game?"), "ask"),
        (_run("The robber moves."), "answer"),
    ],
)
def test_outcome_reads_how_the_run_ended(run: ChatRun, expected: Outcome) -> None:
    assert outcome(run) == expected


def test_count_citations_counts_each_page_citation() -> None:
    assert count_citations("It moves [Catan p. 9], twice [Catan pp. 9–10]. See [this].") == 2


def test_citations_outside_returns_those_no_excerpt_covers() -> None:
    excerpts = [ROBBER, _citation("Seafarers", 4, 6)]
    answer = (
        "It moves [Catan p. 9] [catan p. 9] [Seafarers pp. 6–7] [Seafarers pp. 3–4]"
        " [Seafarers p. 5] [Catan p. 10] [Cities & Knights p. 9] [Catan pp. 10-12]."
    )

    assert citations_outside(answer, excerpts) == [
        "[Catan p. 10]",
        "[Cities & Knights p. 9]",
        "[Catan pp. 10-12]",
    ]


def test_chat_judge_prompt_adds_the_excerpts_after_the_answer() -> None:
    prompt = chat_judge_prompt("Q?", "Ref.", "Ans.", ["[Catan p. 9]\nMove it.", "[Catan p. 3]\nX."])

    assert prompt == (
        f"{judge_prompt('Q?', 'Ref.', 'Ans.')}\n\n"
        "Rulebook excerpts:\n\n[Catan p. 9]\nMove it.\n\n[Catan p. 3]\nX."
    )


def test_chat_judge_prompt_says_when_there_are_no_excerpts() -> None:
    assert chat_judge_prompt("Q?", "Ref.", "Ans.", []).endswith(
        "Rulebook excerpts:\n\nNone: it searched nothing."
    )


async def test_judge_chat_answer_asks_the_judge_model_for_a_structured_reply() -> None:
    reply = ChatJudgeReply(reason="Same fact.", verdict=Verdict.CORRECT, supported=True)
    llm = FakeLLMProvider([reply])

    completion = await judge_chat_answer(llm, SETTINGS, "Q?", "Ref.", "Ans.", ["Excerpt."])

    assert completion.value == reply
    [call] = llm.calls
    assert (call.model, call.instructions, call.parts, call.schema) == (
        "judge",
        CHAT_JUDGE_INSTRUCTIONS,
        [chat_judge_prompt("Q?", "Ref.", "Ans.", ["Excerpt."])],
        ChatJudgeReply,
    )
    assert (call.max_output_tokens, call.reasoning_effort) == (50, "none")


def test_total_usage_adds_up_every_results_tokens() -> None:
    results = [
        _result(GOLDEN, _run("A."), Verdict.CORRECT, True, Usage(1, 2, 3, 4)),
        _result(SCENARIO, _run(question="Which?"), None, None, Usage(10, 20, 30, 40)),
    ]

    assert total_usage(results) == Usage(11, 22, 33, 44)


def test_format_chat_report_shows_the_verdicts_each_question_and_each_scenario() -> None:
    golden = [
        _result(
            GOLDEN,
            _run("Move it [Catan p. 9] [Catan p. 2].", searches=[ROBBER_SEARCH]),
            Verdict.CORRECT,
            True,
        ),
        _result(
            ChatCase("catan-2", "Q?", "Catan", [], "answer", "R.", []),
            _run("Not covered.", WEB_QUESTION),
            Verdict.WRONG,
            False,
        ),
        _result(
            ChatCase("catan-3", "Q?", "Catan", [], "answer", "R.", []),
            _run(question="Which expansions?"),
            Verdict.WRONG,
            None,
        ),
        _result(
            ChatCase("catan-4", "Q?", "Catan", [], "answer", "R.", []),
            _run("About 14%.", route="other", lookups=0),
            Verdict.CORRECT,
            False,
        ),
    ]
    scenarios = [
        _result(SCENARIO, _run(question="Which game?"), None, None, Usage(100, 40, 20, 5)),
        _result(
            ChatCase("partial-1", "Q?", "Catan", [], "offer_web", "R.", []),
            _run("Part of it."),
            Verdict.PARTIAL,
            True,
        ),
    ]

    report = format_chat_report(golden, scenarios, SETTINGS, NOW)

    assert report == (
        "# Chat eval: 2026-12-03 17:05\n"
        "\n"
        "- Each golden question is a new conversation's first message, in a chat set to its"
        " game's base game with every expansion in play, the rulebooks its answer was written"
        " from.\n"
        "- Router fast, rules agent chat; judge grades the answer against the golden answer, and"
        " whether the excerpts the agent found support it.\n"
        "- Each search: hybrid search's top 5.\n"
        "- Cited: the answer's page citations. Outside: those no excerpt the agent found covers.\n"
        "- The answers quote the rulebooks, so they're kept out of this report.\n"
        "- Tokens: 100 in (40 cached), 20 out.\n"
        "\n"
        "| Questions | Count | Correct | Partial | Wrong | Supported | Web search offered |\n"
        "| --- | --: | --: | --: | --: | --: | --: |\n"
        "| all | 4 | 2 | 0 | 2 | 1 | 1 |\n"
        "| Catan | 4 | 2 | 0 | 2 | 1 | 1 |\n"
        "| table | 1 | 1 | 0 | 0 | 1 | 0 |\n"
        "\n"
        "## Questions\n"
        "\n"
        "| Question | Verdict | Supported | Lookups | Cited | Outside | Route | Did |\n"
        "| --- | --- | --- | --: | --: | --: | --- | --- |\n"
        "| catan-1 | correct | yes | 1 | 2 | 1 | rules_question | answered |\n"
        "| catan-2 | wrong | no | 1 | 0 | 0 | rules_question | answered, offered a web search |\n"
        "| catan-3 | wrong | – | 1 | 0 | 0 | rules_question | asked |\n"
        "| catan-4 | correct | no | 0 | 0 | 0 | other | answered |\n"
        "\n"
        "## Scenarios\n"
        "\n"
        "| Scenario | Expected | Got | Passed | Verdict |\n"
        "| --- | --- | --- | --- | --- |\n"
        "| ask-which-game | ask | ask | ✓ | – |\n"
        "| partial-1 | offer_web | answer | ✗ | partial |\n"
    )


def test_format_chat_details_shows_each_cases_searches_answer_and_verdict() -> None:
    robber = Search(
        "robber",
        "[Catan (base game) › Robber, p. 9]\nMove it.",
        [ROBBER, _citation("Seafarers", 4, 6)],
    )
    searches = [robber, Search("pirate", "No excerpts found.", [])]
    results = [
        _result(GOLDEN, _run("Move it [Catan p. 2].", searches=searches), Verdict.PARTIAL, False),
        _result(SCENARIO, _run(question="Which game?"), None, None),
    ]

    assert format_chat_details(results, NOW) == (
        "# Chat eval details: 2026-12-03 17:05\n"
        "\n"
        "## catan-1\n"
        "\n"
        "**Message:** What happens on a 7?\n"
        "\n"
        "**Reference:** The robber moves.\n"
        "\n"
        "**Route:** rules_question\n"
        "\n"
        "**Did:** answered, expected answer.\n"
        "\n"
        "**Searches:**\n"
        "\n"
        '1. "robber"\n'
        "   - Catan › Robber, p. 9 (chunk 1)\n"
        "   - Seafarers › Robber, pp. 4–6 (chunk 1)\n"
        '2. "pirate"\n'
        "   - nothing\n"
        "\n"
        "**Citations outside the excerpts:** [Catan p. 2]\n"
        "\n"
        "**partial.** Reason. Supported: no.\n"
        "\n"
        "Move it [Catan p. 2].\n"
        "\n"
        "## ask-which-game\n"
        "\n"
        "**Message:** How do I win?\n"
        "\n"
        "**Reference:** –\n"
        "\n"
        "**Route:** rules_question\n"
        "\n"
        "**Did:** asked, expected ask. It asked: Which game?\n"
        "\n"
        "**Searches:** none\n"
        "\n"
        "**Citations outside the excerpts:** none\n"
        "\n"
        "**Not graded.**\n"
        "\n"
        "(no answer)\n"
    )
