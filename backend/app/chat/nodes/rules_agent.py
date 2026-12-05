"""The rules path: an agent that finds the game, searches its rulebooks and answers with page
citations, asking the user when it can't tell which game or expansions they mean, and offering a
web search when the rulebook doesn't cover the question."""

from collections.abc import Sequence
from typing import Literal

from langchain_core.messages import (
    AIMessage,
    AnyMessage,
    BaseMessage,
    HumanMessage,
    SystemMessage,
    ToolMessage,
)
from langchain_core.messages.tool import ToolCall
from langgraph.runtime import Runtime
from langgraph.types import interrupt
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.chat.prompts import (
    LAST_ROUND_NOTE,
    RULES_INSTRUCTIONS,
    WEB_OPTIONS,
    WEB_QUESTION,
    format_scope,
)
from app.chat.state import ChatContext, ChatState, ChatUpdate, Citation, Clarification
from app.chat.stream_reply import stream_reply
from app.chat.tools import (
    ASK_USER,
    FIND_GAMES,
    LOOKUPS,
    OFFER_WEB_SEARCH,
    SEARCH_RULES,
    AskUserArgs,
    FindGamesArgs,
    SearchRulesArgs,
    find_games,
    format_games,
    search_rules,
)
from app.config import Settings
from app.db.models import Game
from app.llm.base import Tool
from app.retrieval.hybrid import SearchResult


async def _scope_note(session: AsyncSession, game_id: int, expansion_ids: list[int]) -> str | None:
    games = {
        game.id: game
        for game in await session.scalars(
            select(Game).where(Game.id.in_([game_id, *expansion_ids]))
        )
    }
    if game_id not in games:
        return None  # deleted since
    expansions = [games[id_] for id_ in expansion_ids if id_ in games]
    return format_scope(games[game_id], expansions)


def _tool_rounds(messages: Sequence[BaseMessage]) -> int:
    """The agent's searches and game lookups since the user last wrote: a message, or an answer
    to the agent's question, which may be a new question typed instead of an option. Its
    questions to the user don't count."""
    lookups = {tool.name for tool in LOOKUPS}
    asking = {ASK_USER.name, OFFER_WEB_SEARCH.name}
    rounds = 0
    for message in reversed(messages):
        if isinstance(message, HumanMessage) or (
            isinstance(message, ToolMessage) and message.name in asking
        ):
            break
        if isinstance(message, AIMessage) and any(
            call["name"] in lookups for call in message.tool_calls
        ):
            rounds += 1
    return rounds


def _tools(settings: Settings, lookups_left: bool) -> list[Tool]:
    """The tools the agent may call now: the lookups and its questions only while it has rounds
    left, and the web search offer whenever it's turned on."""
    tools = [*LOOKUPS, ASK_USER] if lookups_left else []
    if settings.web_search_enabled:
        tools.append(OFFER_WEB_SEARCH)
    return tools


async def rules_agent(state: ChatState, runtime: Runtime[ChatContext]) -> ChatUpdate:
    """The agent's next step: a tool call, or the answer, streamed as it's written.

    Notes for this call only are added after the conversation, so its start stays the same for
    OpenAI's prompt cache: which game the chat is about, and, once the agent has used its tool
    rounds, that it must answer now, with nothing left to look up.
    """
    context = runtime.context
    settings = context.settings
    messages = state["messages"]
    notes: list[BaseMessage] = []
    if (game_id := state.get("game_id")) is not None:
        async with context.sessionmaker() as session:
            scope = await _scope_note(session, game_id, state.get("expansion_ids", []))
        if scope is not None:
            notes.append(SystemMessage(scope))
    lookups_left = _tool_rounds(messages) < settings.agent_tool_rounds
    if not lookups_left:
        notes.append(SystemMessage(LAST_ROUND_NOTE))
    message = await stream_reply(
        runtime,
        settings.chat_model,
        settings.chat_reasoning_effort,
        settings.chat_max_output_tokens,
        RULES_INSTRUCTIONS,
        [*messages, *notes],
        _tools(settings, lookups_left),
    )
    return {"messages": [message]}


def _calls(state: ChatState) -> list[ToolCall]:
    message = state["messages"][-1]
    assert isinstance(message, AIMessage)  # the agent's reply is the last message
    return message.tool_calls


def after_agent(state: ChatState) -> Literal["tools", "clarify", "confirm_web", "answer"]:
    """Run the tool the agent called, ask the user its question or whether to search the web, or
    end with its answer.

    The provider asks for one tool call per reply, so the first call decides.
    """
    calls = _calls(state)
    if not calls:
        return "answer"
    if calls[0]["name"] == ASK_USER.name:
        return "clarify"
    if calls[0]["name"] == OFFER_WEB_SEARCH.name:
        return "confirm_web"
    return "tools"


def _citation(result: SearchResult) -> Citation:
    return Citation(
        chunk_id=result.chunk_id,
        rulebook_id=result.rulebook_id,
        game_name=result.game_name,
        section_path=result.section_path,
        page_start=result.page_start,
        page_end=result.page_end,
    )


def _call_id(call: ToolCall) -> str:
    assert call["id"] is not None  # stream_reply copies each call's id from the provider
    return call["id"]


async def run_tools(state: ChatState, runtime: Runtime[ChatContext]) -> ChatUpdate:
    """Each tool call's result, as a tool message for the agent to read.

    A search's excerpts go with its message as citations, which the agent doesn't read. A search
    that finds excerpts saves its game and expansions as the chat's, so follow-ups use them.
    """
    context = runtime.context
    settings = context.settings
    update: ChatUpdate = {}
    results: list[AnyMessage] = []
    async with context.sessionmaker() as session:
        for call in _calls(state):
            if call["name"] == FIND_GAMES.name:
                query = FindGamesArgs.model_validate(call["args"]).query
                families = await find_games(session, settings, query)
                results.append(
                    ToolMessage(
                        format_games(families), tool_call_id=_call_id(call), name=call["name"]
                    )
                )
            elif call["name"] == SEARCH_RULES.name:
                args = SearchRulesArgs.model_validate(call["args"])
                search = await search_rules(
                    session,
                    context.embedder,
                    settings,
                    args.game_id,
                    args.expansion_ids,
                    args.query,
                )
                results.append(
                    ToolMessage(
                        search.text,
                        tool_call_id=_call_id(call),
                        name=call["name"],
                        artifact=[_citation(result) for result in search.results],
                    )
                )
                if search.results:
                    update["game_id"] = args.game_id
                    update["expansion_ids"] = args.expansion_ids
            else:
                raise ValueError(f"the rules agent called a tool it doesn't have: {call['name']}")
    update["messages"] = results
    return update


def _ask(call: ToolCall, question: Clarification) -> ChatUpdate:
    """Stop until the user answers, then give the answer as the call's result.

    LangGraph runs the node again from the start when the answer comes, so nothing may happen
    before interrupt().
    """
    answer = interrupt(question)
    return {"messages": [ToolMessage(str(answer), tool_call_id=_call_id(call), name=call["name"])]}


async def clarify(state: ChatState) -> ChatUpdate:
    """Ask the user the agent's question.

    The graph then sends the answer to the router, as with the player count question, so a reply
    about something else is answered on its own path.
    """
    call = _calls(state)[0]
    args = AskUserArgs.model_validate(call["args"])
    return _ask(
        call, Clarification(question=args.question, options=args.options, multiple=args.multiple)
    )


async def confirm_web(state: ChatState) -> ChatUpdate:
    """Ask the user whether to search the web for the question the rulebook doesn't cover."""
    call = _calls(state)[0]
    return _ask(call, Clarification(question=WEB_QUESTION, options=WEB_OPTIONS, multiple=False))


def after_confirm(state: ChatState) -> Literal["web_answer", "reply", "router"]:
    """Search when the user picked "Search the web", and give a short reply to "No thanks".
    Anything else, such as a question typed instead, goes to the router to be answered on its own
    path. "No thanks" doesn't: the router sends an answer to the agent's offer back to the agent,
    which could search again or offer again."""
    answer = state["messages"][-1].text
    if answer == WEB_OPTIONS[0]:
        return "web_answer"
    if answer == WEB_OPTIONS[1]:
        return "reply"
    return "router"
