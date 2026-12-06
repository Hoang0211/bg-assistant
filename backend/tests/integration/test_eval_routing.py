from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.chat.nodes.router import RouteChoice
from app.chat.prompts import GAME_SET_NOTE
from app.evaluation.routing import RoutingMessage, RoutingResult, route
from app.llm.fake import FakeLLMProvider
from tests.helpers import add_game, chat_context


async def test_route_sets_the_chat_to_the_messages_game(
    db_session: AsyncSession, sessionmaker: async_sessionmaker[AsyncSession]
) -> None:
    await add_game(db_session, "Catan")
    message = RoutingMessage(
        id="rules-1", game="Catan", message="How likely is an 8?", route="rules_question"
    )
    llm = FakeLLMProvider([RouteChoice(route="rules_question")])

    result = await route(chat_context(llm, sessionmaker), message)

    assert result == RoutingResult(message, "rules_question")
    assert llm.calls[0].parts[0] == GAME_SET_NOTE
