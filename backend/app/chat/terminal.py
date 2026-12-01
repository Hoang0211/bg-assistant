"""The chat in a terminal (`just chat`): the same conversations and events the API sends, typed and
printed instead.

Each line typed is a new message, or the answer to the question the last reply stopped on, whose
options are lettered so one can be picked by its letter.
"""

import signal
import string
from collections.abc import AsyncIterator, Callable, Generator
from contextlib import contextmanager

from langchain_core.messages import HumanMessage
from langgraph.types import Command
from sqlalchemy.ext.asyncio import AsyncSession

from app.chat.graph import ChatGraph
from app.chat.state import ChatContext, ChatState, Citation
from app.chat.streaming import (
    ChatEvent,
    CitationsEvent,
    ClarificationEvent,
    RecommendationsEvent,
    RouteEvent,
    TokenEvent,
    ToolCallEvent,
    WebSourcesEvent,
)
from app.db.models import Conversation
from app.services.conversations import (
    create_conversation,
    get_conversation,
    stream_conversation,
    waiting_question,
)

PROMPT = "you> "


def _lettered(question: ClarificationEvent) -> dict[str, str]:
    """The question's options by letter: a, b, c and on."""
    return dict(zip(string.ascii_lowercase, question.options, strict=False))


def format_question(question: ClarificationEvent) -> str:
    """The question with its options lettered, and how to answer it."""
    lines = [question.question]
    lines += [f"  {letter}) {option}" for letter, option in _lettered(question).items()]
    if question.options:
        pick = "one or more letters, like a, c" if question.multiple else "a letter"
        lines.append(f"  (pick {pick}, or type your own answer)")
    return "\n".join(lines)


def answer_text(typed: str, question: ClarificationEvent) -> str:
    """The answer to send: the options the typed letters pick, joined by commas, or the text as
    typed when it isn't only letters of options (or picks several when only one may be)."""
    options = _lettered(question)
    letters = typed.replace(",", " ").lower().split()
    picked = letters and all(letter in options for letter in letters)
    if picked and (question.multiple or len(letters) == 1):
        return ", ".join(options[letter] for letter in letters)
    return typed.strip()


def _pages(citation: Citation) -> str:
    if citation["page_start"] == citation["page_end"]:
        return f"p. {citation['page_start']}"
    return f"pp. {citation['page_start']}-{citation['page_end']}"


def event_line(event: ChatEvent) -> str | None:
    """What the terminal shows for an event, in brackets so it stands apart from the reply; none
    for the reply's text, a question and the end, which the chat prints itself."""
    match event:
        case RouteEvent():
            return f"[{event.route.replace('_', ' ')}]"
        case ToolCallEvent():
            args = ", ".join(f"{name}={value}" for name, value in event.args.items())
            return f"[{event.name}: {args}]"
        case CitationsEvent():
            found = "; ".join(
                f"{citation['game_name']} {_pages(citation)} ({citation['section_path']})"
                for citation in event.citations
            )
            return f"[found: {found}]"
        case RecommendationsEvent():
            names = ", ".join(game["name"] for game in event.games)
            relaxed = f"; dropped: {', '.join(event.relaxed)}" if event.relaxed else ""
            fit = "game fits" if event.total == 1 else "games fit"
            return f"[{event.total} {fit}: {names}{relaxed}]"
        case WebSourcesEvent():
            pages = "".join(f"\n  {page['title']}: {page['url']}" for page in event.pages)
            return f"[sources:{pages}]"
        case _:
            return None


async def _print_run(events: AsyncIterator[ChatEvent]) -> ClarificationEvent | None:
    """Print a run's events as they come; return the question it stopped on, if any."""
    question = None
    in_reply = False
    async for event in events:
        if isinstance(event, TokenEvent):
            print(event.text, end="", flush=True)
            in_reply = True
            continue
        if in_reply:
            print()
            in_reply = False
        if isinstance(event, ClarificationEvent):
            question = event
            print(format_question(event))
        elif line := event_line(event):
            print(line)
    return question


@contextmanager
def _plain_ctrl_c() -> Generator[None, None, None]:
    """Ctrl+C raises KeyboardInterrupt at once, as outside asyncio. asyncio.run's own handler only
    marks the chat cancelled, which would end it with an error at its next await, after input()
    returns (on Linux, only once Enter is pressed)."""
    handler = signal.signal(signal.SIGINT, signal.default_int_handler)
    try:
        yield
    finally:
        signal.signal(signal.SIGINT, handler)


async def chat(
    session: AsyncSession,
    graph: ChatGraph,
    context: ChatContext,
    conversation_id: int | None = None,
    read: Callable[[str], str] = input,
) -> None:
    """Chat until the input ends (Ctrl+C, or Ctrl+Z and Enter on Windows): in a new conversation,
    made on the first message, or in the one with `conversation_id`."""
    conversation: Conversation | None = None
    question: ClarificationEvent | None = None
    if conversation_id is not None:
        conversation = await get_conversation(session, conversation_id)
        print(f"[conversation {conversation.id}: {conversation.title}]")
        question = await waiting_question(graph, conversation.id)
        if question is not None:
            print(format_question(question))

    while True:
        try:
            with _plain_ctrl_c():
                typed = read(PROMPT)
        except (EOFError, KeyboardInterrupt):
            print()
            break
        if not typed.strip():
            continue
        if conversation is None:
            conversation = await create_conversation(session, graph, context.settings, typed)
            print(f"[conversation {conversation.id}]")
        run: ChatState | Command[str]
        if question is not None:
            run = Command(resume=answer_text(typed, question))
        else:
            run = {"messages": [HumanMessage(typed)]}
        question = await _print_run(stream_conversation(session, graph, conversation, run, context))

    if conversation is not None:
        print(f"To continue this chat: just chat --conversation {conversation.id}")
