from app.chat.checkpointer import checkpoint_url


def test_checkpoint_url_drops_the_driver_name_and_keeps_the_escapes() -> None:
    url = checkpoint_url("postgresql+psycopg://bg:p%40ss@localhost:5432/bg_assistant")

    assert url == "postgresql://bg:p%40ss@localhost:5432/bg_assistant"
