from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

from app.llm.base import ReasoningEffort


class Settings(BaseSettings):
    """Application settings.

    Values come from environment variables first, then `backend/.env`, then the defaults below.
    """

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")
    database_url: str = "postgresql+psycopg://bg:bg@localhost:5432/bg_assistant"

    # The most connections the chat's checkpointer keeps open; it opens them only when a chat
    # needs one, so starting the app connects to nothing.
    checkpoint_pool_size: int = 5

    # Relative paths are resolved from the directory the app runs in (backend/).
    upload_dir: Path = Path("data/uploads")

    # The eval's own database, on the same server as database_url; just eval-ingest builds it.
    eval_database_name: str = "bg_assistant_eval"

    # The eval's questions and library, and the rulebook PDFs it's built from.
    eval_dir: Path = Path("eval")
    eval_rulebooks_dir: Path = Path("data/rulebooks")

    # A page with fewer characters in its text layer (scanned or nearly blank) has nothing for
    # just eval-text to compare the Markdown with, so it isn't checked.
    eval_text_min_page_chars: int = 100

    # Largest rulebook PDF accepted, in MB.
    max_upload_mb: int = 50

    # Off in tests, so starting the app there doesn't ingest rulebooks from the dev database.
    run_ingestion_worker: bool = True

    # Sections with fewer tokens are merged into a neighbouring section. The parser's headings are
    # the rulebook's real section titles, so sections are merged only when they're tiny.
    chunk_min_tokens: int = 20

    # A section over the max is split into chunks of about the target size.
    chunk_target_tokens: int = 350
    chunk_max_tokens: int = 450

    # A chunk's last element is repeated in the next chunk if it's at most this long.
    chunk_overlap_tokens: int = 50

    # A table with no caption gets a copy of the paragraph right above it, which often introduces
    # it, if that paragraph is at most this long. Power Grid's is about 20.
    chunk_table_intro_tokens: int = 60

    # Embedding model from Hugging Face. Changing it means reindexing, and a migration if its
    # vector size differs.
    embedding_model: str = "BAAI/bge-base-en-v1.5"

    # Hybrid search: candidates kept from vector and from full-text search, and Reciprocal Rank
    # Fusion's k.
    vector_candidates: int = 30
    full_text_candidates: int = 30
    rrf_k: int = 60

    # Chunks a search returns: the ones sent to the LLM, and the ones the eval scores.
    search_results: int = 8

    # Cross-encoder from Hugging Face that reorders hybrid search's top `rerank_candidates`
    # before the top `search_results` are kept. `rerank` switches it off (RERANK=false).
    rerank: bool = True
    reranker_model: str = "cross-encoder/ms-marco-MiniLM-L-6-v2"
    rerank_candidates: int = 20

    # Games a recommendation request returns, for the LLM to explain.
    recommendation_results: int = 5

    # The rules agent's find_games: a game matches when the name and the query share enough
    # letter triples (pg_trgm's word similarity, whichever way round is higher). Tried on
    # 2026-11-26: real matches scored 0.62 or more, typos included ("splender"), and unrelated
    # names 0.33 or less ("catan" against Carcassonne). Equal scores are ordered by the whole
    # name's similarity, so "catan junior" puts Catan Junior before Catan. At most this many game
    # families come back.
    game_match_threshold: float = 0.5
    game_candidates: int = 5

    # "openai", or "fake" for scripted replies with no API key (tests always use it; the app's
    # fake writes the same page for each page parsed, which is all the e2e tests need).
    llm_provider: Literal["openai", "fake"] = "openai"
    openai_api_key: SecretStr = SecretStr("")  # set in .env only

    # LangSmith tracing of each chat run, LLM call and search: on only when switched on in .env
    # with a key there, since the traces (messages, rulebook excerpts, answers) leave the machine.
    langsmith_tracing: bool = False
    langsmith_api_key: SecretStr = SecretStr("")  # set in .env only
    langsmith_project: str = "bg-assistant"

    # Seconds before a request to the LLM is given up and retried.
    llm_timeout_seconds: float = 120

    # Times the SDK retries a call after a rate limit, a server error or a dropped connection,
    # waiting longer before each try.
    llm_max_retries: int = 2

    # The vision model that writes each rulebook page as Markdown, and its reasoning effort.
    # The output cap is a spending guard: the densest page tried needed about 1,900 tokens.
    parser_model: str = "gpt-6.1-terra"
    parser_reasoning_effort: ReasoningEffort = "low"
    parser_max_output_tokens: int = 4000
    # A page the model can't read is skipped and the parse goes on, but this many in a row stop
    # it, since then the cause is likely not the pages (a wrong setting, say).
    parse_max_failures_in_a_row: int = 3

    # Each page is rendered so its longer side is this many pixels: enough for the densest page
    # tried, at about 3,300 input tokens a page.
    parser_image_px: int = 2048

    # The model that answers rules questions from the retrieved chunks, as chat will, and the one
    # that grades the eval's answers against the golden answers. The output caps are spending
    # guards: they include the reasoning tokens.
    chat_model: str = "gpt-6.1-terra"
    chat_reasoning_effort: ReasoningEffort = "low"
    chat_max_output_tokens: int = 1500
    judge_model: str = "gpt-6.1-sol"
    judge_reasoning_effort: ReasoningEffort = "low"
    judge_max_output_tokens: int = 800

    # The cheap model for chat's small jobs: routing each message, reading a recommendation
    # request, and short replies to anything else. "low", not "none": with no reasoning it has
    # been reported to add a stray message to structured replies.
    fast_model: str = "gpt-6-luna"
    fast_reasoning_effort: ReasoningEffort = "low"
    fast_max_output_tokens: int = 1000

    # The router and the recommendation request read only this many of the latest messages: the
    # request being made, and enough before it for a follow-up like "something shorter".
    recent_messages: int = 10

    # How many conversations are kept: creating one more deletes the least recently used, with
    # its saved state, so the sidebar and the checkpointer's tables don't grow forever.
    max_conversations: int = 10

    # A conversation's title is its first message, cut at a word to this many characters.
    conversation_title_length: int = 60

    # The rules agent's lookups (finding the game, searching) since the user last wrote, a message
    # or an answer to its question: after this many, it must answer from what it has, so a
    # confused agent can't loop and keep spending.
    agent_tool_rounds: int = 5

    # Whether the rules agent may offer to search the web when the rulebook doesn't cover a
    # question; each search the user agrees to is billed by OpenAI on top of the tokens.
    web_search_enabled: bool = True

    # The answer check's full answers quote the rulebooks, so they're written here, git-ignored,
    # instead of to the committed reports.
    eval_answers_dir: Path = Path("data/answer-checks")

    # Lists frontend origins allowed to call API from browser
    cors_origins: list[str] = ["http://localhost:3000"]


@lru_cache
def get_settings() -> Settings:
    """Return the settings, created on the first call and reused afterwards."""
    return Settings()
