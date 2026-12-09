import pytest
from pydantic import ValidationError

from app.schemas.chat import ChatScope


# Just past each end of Postgres's `integer`, the type of every id column. ConversationCreate
# takes these fields from ChatScope.
@pytest.mark.parametrize(
    "scope",
    [
        {"game_id": 2_147_483_648},
        {"game_id": -2_147_483_649},
        {"game_id": 1, "expansion_ids": [2, 2_147_483_648]},
        {"game_id": 1, "expansion_ids": [2, -2_147_483_649]},
    ],
)
def test_scope_rejects_an_id_past_its_column(scope: dict[str, object]) -> None:
    with pytest.raises(ValidationError):
        ChatScope.model_validate(scope)
