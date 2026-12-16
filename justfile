# just's default shell is sh, which Windows doesn't have; use PowerShell there instead.
set windows-shell := ["powershell.exe", "-NoLogo", "-NoProfile", "-Command"]

# List the available recipes.
default:
    @just --list

# --- Running the app ---

# Start the database and both dev servers together (Ctrl+C stops the servers).
[parallel]
dev: db dev-backend dev-frontend

# Start only the database container and wait until it's healthy.
db:
    docker compose up -d --wait db

# Run the backend dev server with auto-reload.
[working-directory: 'backend']
dev-backend:
    uv run uvicorn app.main:app --reload --loop asyncio:SelectorEventLoop

# Run the frontend dev server.
[working-directory: 'frontend']
dev-frontend:
    npm run dev

# Build and start the whole app in containers.
up:
    docker compose up --build -d --wait

# Stop and remove the containers (the database data is kept).
down:
    docker compose down

# Run Storybook.
[working-directory: 'frontend']
storybook:
    npm run storybook

# --- Checks ---

# Run every lint, format and type check.
lint: lint-backend lint-frontend

[working-directory: 'backend']
lint-backend:
    uv run ruff check
    uv run ruff format --check
    uv run mypy

[working-directory: 'frontend']
lint-frontend:
    npm run lint
    npm run format:check
    npm run typecheck

# Format all code in place.
format: format-backend format-frontend

[working-directory: 'backend']
format-backend:
    uv run ruff check --fix
    uv run ruff format

[working-directory: 'frontend']
format-frontend:
    npm run format

# Run the backend and frontend tests.
test: test-backend test-frontend

[working-directory: 'backend']
test-backend:
    uv run pytest --cov

[working-directory: 'frontend']
test-frontend:
    npm run test
    npm run test:storybook

# Run the tests that call OpenAI (a few cents; needs OPENAI_API_KEY in backend/.env).
[working-directory: 'backend']
test-live:
    uv run --env-file .env pytest -m live --force-enable-socket

# A failure keeps the stack up to look into; `just e2e-down` removes it. It uses the same ports
# as `just dev` and `just up`, so stop the dev servers and run `just down` first: the dev
# database keeps running in Docker after Ctrl+C.
# Run the Playwright end-to-end tests on a stack of their own, started afresh (needs `just download-models` once).
[working-directory: 'frontend']
e2e: e2e-up && e2e-down
    npm run e2e

# Start the end-to-end tests' stack afresh: its database starts empty.
e2e-up: e2e-down
    docker compose -f docker-compose.yml -f docker-compose.e2e.yml up --build -d --wait

# Remove the end-to-end tests' stack.
e2e-down:
    docker compose -f docker-compose.yml -f docker-compose.e2e.yml down --volumes

# --- Database and API types ---

# Apply database migrations.
[working-directory: 'backend']
migrate:
    uv run alembic upgrade head

# Regenerate the frontend's API types from the backend's OpenAPI schema.
[working-directory: 'backend']
gen-types:
    uv run python -m app.export_openapi ../frontend/openapi.json
    npm --prefix ../frontend run gen:api

# Download the embedding model and the reranker (about 0.6 GB, once per machine; the tests need them).
[working-directory: 'backend']
download-models:
    uv run python -m app.ingestion.download_models

# --- Engine ---

# Parse, chunk and embed the stored rulebooks again: `just reindex`, `just reindex --game 3`;
# `--reparse` makes the model read the pages again instead of using the stored Markdown (paid).
[working-directory: 'backend']
reindex *args:
    uv run python -m app.cli reindex {{args}}

# Build the eval database from backend/eval/library.json and ingest its rulebooks; stored Markdown
# is reused, and `just eval-ingest --reparse` makes the model read every page again (paid).
[working-directory: 'backend']
eval-ingest *args:
    uv run python -m app.cli eval-ingest {{args}}

# Search the eval database for each golden question and write a report to backend/eval/reports/.
[working-directory: 'backend']
eval:
    uv run python -m app.cli eval

# Compare the eval database's Markdown with each PDF page's text layer and write a report to
# backend/eval/reports/; the least-kept pages' missing and added words are printed, not saved.
[working-directory: 'backend']
eval-text:
    uv run python -m app.cli eval-text

# Answer each golden question from its top chunks and grade the answers, which spends OpenAI
# credit (about $0.10); the report goes to backend/eval/reports/, the full answers to the
# git-ignored backend/data/answer-checks/.
[working-directory: 'backend']
eval-answers:
    uv run python -m app.cli eval-answers

# Route each message in backend/eval/routing_messages.json with the chat's router, which spends a
# little OpenAI credit; the report goes to backend/eval/reports/.
[working-directory: 'backend']
eval-routing:
    uv run python -m app.cli eval-routing

# Send each golden question and each scenario in backend/eval/chat_scenarios.json through the chat
# on the eval database, then grade the answers, which spends OpenAI credit; the report goes to
# backend/eval/reports/, the full answers to the git-ignored backend/data/answer-checks/.
[working-directory: 'backend']
eval-chat:
    uv run python -m app.cli eval-chat

# Chat with the assistant in the terminal, saved to the dev database like the app's chats; each
# reply spends a little OpenAI credit. `just chat --conversation 3` continues chat 3.
[working-directory: 'backend']
chat *args:
    uv run python -m app.cli chat {{args}}
