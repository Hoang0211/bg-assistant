from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field

from app.chat.history import HistoryMessage
from app.chat.streaming import ClarificationEvent
from app.db.limits import DbInt


class ChatScope(BaseModel):
    """The game a conversation's rules questions are about, and its expansions in play."""

    model_config = ConfigDict(extra="forbid")

    game_id: DbInt | None = Field(
        default=None,
        description="A base game, or an expansion whose base game isn't in the library; null "
        "for none, so the assistant asks which game when it needs one.",
    )
    expansion_ids: list[DbInt] = Field(default=[], description="Expansions of that game.")


class ConversationCreate(ChatScope):
    """Body for starting a conversation, when its first message is sent."""

    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    message: str = Field(
        min_length=1,
        description="The first message, which titles the conversation; send it to the "
        "conversation's messages next.",
    )


class ConversationRead(BaseModel):
    """A conversation as the sidebar lists it."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    title: str
    updated_at: datetime = Field(description="When a message was last sent.")


class ConversationUpdate(BaseModel):
    """Body for renaming a conversation."""

    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    title: str = Field(min_length=1, max_length=200)


class ConversationDetail(ConversationRead, ChatScope):
    """A conversation opened again: its messages and the question it waits on."""

    messages: list[HistoryMessage]
    question: ClarificationEvent | None = Field(
        description="The question the last reply asked, while it's unanswered; the next message "
        "answers it."
    )


class MessageSend(BaseModel):
    """Body for sending a message, or the answer to the question the conversation waits on."""

    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    text: str = Field(min_length=1)
