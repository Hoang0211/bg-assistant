import pytest

from app.db.limits import INT_MAX, INT_MIN, fits_integer


@pytest.mark.parametrize("value", [INT_MIN, 0, INT_MAX])
def test_fits_integer_takes_every_value_of_the_column(value: int) -> None:
    assert fits_integer(value)


@pytest.mark.parametrize("value", [INT_MIN - 1, INT_MAX + 1])
def test_fits_integer_refuses_a_value_past_either_end(value: int) -> None:
    assert not fits_integer(value)


def test_the_range_is_postgres_integer() -> None:
    assert (INT_MIN, INT_MAX) == (-(2**31), 2**31 - 1)
