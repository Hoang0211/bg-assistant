from langchain_core.messages import HumanMessage, SystemMessage
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.chat.nodes.reply import reply
from app.chat.prompts import format_scope
from app.chat.state import ChatState
from app.llm.fake import FakeLLMProvider
from tests.helpers import add_game, chat_runtime


async def test_reply_tells_the_model_which_game_the_chat_is_about(
    db_session: AsyncSession, sessionmaker: async_sessionmaker[AsyncSession]
) -> None:
    catan = await add_game(db_session, "Catan")
    question = HumanMessage("Any idea what game we're talking about?")
    llm = FakeLLMProvider(["Catan."])
    state: ChatState = {"messages": [question], "game_id": catan.id, "expansion_ids": []}

    await reply(state, chat_runtime(llm, sessionmaker))

    assert llm.chat_calls[0].messages == [question, SystemMessage(format_scope(catan, []))]
