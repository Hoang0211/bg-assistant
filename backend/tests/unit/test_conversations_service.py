import pytest

from app.services.conversations import conversation_title


@pytest.mark.parametrize(
    ("message", "length", "title"),
    [
        ("How do I set up Catan?", 60, "How do I set up Catan?"),
        ("  Can I trade\n\nwith   the bank? ", 60, "Can I trade with the bank?"),
        ("Can ships move past the robber?", 18, "Can ships move…"),
        ("Can ships move past the robber?", 20, "Can ships move past…"),
        ("Ships, robbers and pirates", 10, "Ships…"),
        ("Supercalifragilisticexpialidocious", 10, "Supercali…"),
    ],
    ids=["short", "spaces", "half a word", "whole word", "comma", "one long word"],
)
def test_conversation_title_puts_the_message_on_one_line_and_cuts_it_at_a_word(
    message: str, length: int, title: str
) -> None:
    assert conversation_title(message, length) == title
