"""The range of Postgres's `integer`, the type of every id and number column.

A value outside it can't be stored or looked up: the database raises an error, which would be a
500. Fields that take one refuse it (a 422), and an id outside it is one no row can have (a 404).
Numbers the LLM writes, which nothing refuses, are clamped or treated as unknown ids instead.
"""

from typing import Annotated

from pydantic import Field

INT_MIN = -2_147_483_648
INT_MAX = 2_147_483_647

# A number for an `integer` column; types built on it can narrow the range further.
DbInt = Annotated[int, Field(ge=INT_MIN, le=INT_MAX)]


def fits_integer(value: int) -> bool:
    """Whether the value fits an `integer` column; an id that doesn't can't be any row's."""
    return INT_MIN <= value <= INT_MAX


def clamp_integer(value: int) -> int:
    """The value brought within an `integer` column's range, so a column can be compared with it
    without an error. A number past an end becomes that end, so a comparison gives the same result
    as with the number itself, except against a value stored at that very end."""
    return min(max(value, INT_MIN), INT_MAX)
