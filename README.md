# Board Game Assistant

[![CI](https://github.com/Hoang0211/bg-assistant/actions/workflows/ci.yml/badge.svg)](https://github.com/Hoang0211/bg-assistant/actions/workflows/ci.yml)

Ask questions about your board games' rules and get answers with page citations from the rulebooks you upload, or ask what to play from your own library. A local, full-stack RAG app: Next.js, FastAPI, Postgres with pgvector, OpenAI and LangGraph.

**[Component library (Storybook)](https://hoang0211.github.io/bg-assistant/storybook/)** · **[API reference](https://hoang0211.github.io/bg-assistant/api/)** · **[Architecture](docs/ARCHITECTURE.md)**

![A rules question about Catan answered with page citations, a citation opening the rulebook at that page, then games recommended for four players under an hour](docs/demo.gif)

<sub>The Catan rulebook page is © Catan GmbH, shown for demonstration.</sub>

## What it does

- **A library of games and rulebooks.** Add your games with their details and any number of rulebook PDFs. A vision model reads each page into Markdown, which is split by its headings and indexed for search. Each rulebook's page shows its PDF and, in a Text tab, the text to correct by hand; a page the model couldn't read can be read again or typed in.
- **Rules questions, answered from the rulebook.** Answers stream in with page citations, and a citation opens the PDF at that page. When it isn't clear which game or which expansions you mean, the assistant asks first. When the rulebook doesn't cover a question, it says so and offers to search the web, and labels the web's answer with its sources.
- **Recommendations from your library.** "A co-op game for 5 under an hour" becomes a database query over your own games, loosened when nothing fits, and the answer explains each pick from the game's details.

Chats are saved, listed in a sidebar, and can be renamed or deleted. It's a single-user app with no accounts, made to run on one machine.

## How it works

```mermaid
flowchart LR
  browser([Browser])
  next[Next.js<br/>pages and components]
  subgraph backend [FastAPI]
    api[REST API and SSE]
    worker[Ingestion worker]
    chat[Chat graph<br/>LangGraph]
    search[Hybrid search<br/>and reranker]
  end
  db[(Postgres<br/>pgvector, full-text search,<br/>chat checkpoints)]
  openai[OpenAI<br/>page reading, chat models,<br/>web search]
  models[Local models<br/>BGE embedder,<br/>MiniLM reranker]

  browser --> next
  browser -- "requests, streamed replies" --> api
  api --> worker
  api --> chat
  worker -- "page images" --> openai
  worker -- "chunks to embed" --> models
  worker --> db
  chat --> openai
  chat --> search
  search --> models
  search --> db
  api --> db
```

**Adding a rulebook**
1. The upload is checked (size, a duplicate of a rulebook already in the library, a readable PDF), stored, and queued for a background worker.
2. Each page is rendered as an image and a vision model (`gpt-6.1-terra`) writes it as Markdown: heading levels, tables, and the rules printed inside pictures. Each page is saved as soon as it's read, so a failure loses one page, and the Markdown is kept, so re-indexing costs nothing.
3. A rulebook-aware chunker splits the Markdown at its headings into chunks of about 350 tokens (tables and glossary entries get their own), starts each with its section path, and embeds them locally with `BAAI/bge-base-en-v1.5`.

**Answering a message**
1. A router (`gpt-6-luna`) sends each message to the rules agent, to recommendations, or to a short reply.
2. The rules agent (`gpt-6.1-terra`) works with tools: find the game by a fuzzy name match, search its rulebooks, ask the user, or offer a web search. A search runs vector and full-text search over the game and its expansions, merges them with Reciprocal Rank Fusion, and a cross-encoder reranks the top 20; the best 8 go to the model.
3. The reply streams to the browser over Server-Sent Events. LangGraph's Postgres checkpointer saves each conversation, so a question waiting on the user survives a restart.

The full design, with the reasons behind each choice, is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Evaluation

Every change to parsing, chunking, search or the chat was measured against a fixed set: 30 questions written from 7 rulebooks (Sea Salt & Paper with two expansions, Rebel Princess, Splendor, Catan and Power Grid), each with where its answer is printed, short phrases of the answer, and a reference answer. The rulebooks can't be committed, so the evals run locally; their reports are in [backend/eval/reports/](backend/eval/reports/).

| Measure | How | Result |
|---|---|---|
| Retrieval | The chat's search for each question; a hit is a chunk holding a phrase of the answer | Recall@5 0.96 (from 0.89: 0.90 with the table rule, then 0.96 with the reranker), Recall@8 0.99, MRR 0.86 (from 0.79) |
| Chat answers | Each question through the real chat graph, graded by a stronger model (`gpt-6.1-sol`) against the reference answer | 29 of 30 correct (from 27); all 30 supported by the excerpts the chat found |
| Chat behaviour | 11 scenarios: asking which game or expansions, switching game by name, offering a web search when the rulebook falls short | 11 of 11 |
| Routing | 44 labelled messages, including follow-ups and answers to the chat's own questions | 44 of 44 |

The gains came from changes the evals decided:
- **The parser:** a vision model against Docling, a local layout model, each in its own eval database, under a rule set before the answers were checked. They tied on correct answers, and the vision model stayed: it reads the rules printed inside pictures, for about $0.006 a page, once.
- **The retrieval metric:** scoring by the answer's phrases instead of its page showed misses that page scores hid, since every chunk of a one-page rulebook counts as a hit by page.
- **Search:** a table with no caption gets the sentence that introduces it; a cross-encoder reranker over hybrid search's top 20 (three rerankers tried); and 8 results instead of 5, chosen with the chat eval.

**Known limit:** the one wrong answer needs a rule printed once in a section's introduction (when an expansion's event applies, and to whom), which a search about one of the section's entries doesn't find, so the answer states the event's rule too broadly. Retrieving a section's own text along with any subsection found is the fix I'd try next.

## Testing and CI

- **No real model calls in tests.** pytest forces a fake LLM provider and blocks the network, so a test can't spend credit; the end-to-end tests use a scripted provider that drives the real chat graph, tools and database. Tests that need OpenAI are marked `live` and run only on request.
- **Backend:** pytest against a real Postgres started by testcontainers, each test rolled back; 97% coverage, with 80% enforced in CI.
- **Frontend:** Vitest, React Testing Library and MSW for components and hooks; a Storybook story for every state, each run as a test with accessibility checks. The MSW handlers are checked against the API schema.
- **The API contract:** the frontend's TypeScript types are generated from FastAPI's OpenAPI schema, and CI fails when they're out of date.
- **End to end:** Playwright on a Docker stack of its own, started empty for each run.
- **CI:** four jobs on every pull request (backend, frontend, contract, end to end). Each push to `main` then publishes the Storybook and the API reference to GitHub Pages.

## Tech stack

- **Frontend:** Next.js (App Router), TypeScript, Tailwind CSS, shadcn/ui, TanStack Query, react-hook-form with zod, react-pdf, Storybook
- **Backend:** Python 3.12, FastAPI, SQLAlchemy (async), Alembic, LangGraph
- **Data and ML:** PostgreSQL with pgvector and pg_trgm, OpenAI (vision-model page reading, structured outputs, tool calls, web search), BAAI bge embeddings, a cross-encoder reranker, PyMuPDF, LangSmith
- **Quality:** pytest, testcontainers, Vitest, React Testing Library, MSW, Playwright, Ruff, mypy, ESLint, Prettier, pre-commit, GitHub Actions

## Getting started

### Prerequisites

- [Docker Desktop](https://www.docker.com/products/docker-desktop/) (Compose v2.24 or newer): runs Postgres, or the whole app
- [uv](https://docs.astral.sh/uv/): installs Python 3.12 and the backend's packages
- [Node.js](https://nodejs.org/) 24: runs the Next.js frontend and its tooling
- [just](https://just.systems/): runs the project's commands
- An [OpenAI API key](https://platform.openai.com/api-keys): reading rulebooks and chatting call OpenAI (the tests don't)

### Set up

```sh
git clone https://github.com/Hoang0211/bg-assistant.git
cd bg-assistant
```

Install the dependencies:

```sh
cd backend
uv sync
cd ../frontend
npm ci
cd ..
```

Copy `backend/.env.example` to `backend/.env` and set `OPENAI_API_KEY`. Reading a rulebook costs about $0.006 a page, once, since its text is stored.

Download the embedding model and the reranker (about 0.6 GB). The app would fetch them on first use, but the tests need them in advance:

```sh
just download-models
```

Optionally, install the Git hooks that format and lint each commit:

```sh
uv tool install pre-commit
pre-commit install
```

### Run

| Command | What it does |
|---|---|
| `just dev` | Starts Postgres in Docker, plus the backend and frontend dev servers with hot reload |
| `just up` | Builds and runs the whole app in containers |
| `just down` | Stops and removes the containers (the database and the downloaded models are kept) |

Before the first `just dev`, set up the database: `just db`, then `just migrate`. `just up` runs migrations itself.

Then open http://localhost:3000. The API docs are at http://localhost:8000/docs.

The first rules question after a start takes several seconds longer than the rest: the embedding model and the reranker load on their first use rather than at startup, so `just dev` restarts quickly on each save. Under `just dev`, each page is also compiled the first time it's opened. Later questions don't wait for either.

## Development

| Command | What it does |
|---|---|
| `just lint` | Ruff, mypy, ESLint, Prettier and TypeScript checks |
| `just format` | Formats the backend and frontend code |
| `just test` | Backend tests with coverage, frontend unit tests and Storybook story tests |
| `just e2e` | Playwright end-to-end tests, on a stack of their own that starts empty (stop the dev servers and run `just down` first) |
| `just storybook` | Storybook at http://localhost:6006 |
| `just gen-types` | Regenerates the frontend's API types from the backend |
| `just reindex` | Chunks and embeds the stored rulebooks again, from their stored text (reads any unread pages first, which spends credit) |
| `just chat` | Chats with the assistant in the terminal (spends OpenAI credit) |

The evals need the rulebook PDFs listed in `backend/eval/library.json`, in `backend/data/rulebooks/`:

| Command | What it does |
|---|---|
| `just eval-ingest` | Builds the eval's own database from those PDFs (reading new ones spends credit) |
| `just eval` | The retrieval eval (free) |
| `just eval-chat` | The chat eval: each question and scenario through the chat, then graded (about $0.45) |
| `just eval-routing` | The routing eval (under $0.01) |

Run `just` to list every command.

## What would change for production

This is built as a local, single-user app. A hosted version for many users would need:

- **Accounts and a library per user:** sign-in, and every game, rulebook, chunk and chat scoped to its owner, with each query filtered by the signed-in user.
- **A durable job queue:** today's queue lives in the one backend process's memory, and a restart queues the unfinished rulebooks again from their status in the database. With several workers, jobs would live in the database, claimed with `FOR UPDATE SKIP LOCKED`, held by a lease renewed after each page, with each write checked against the current claim so a worker that lost its job can't overwrite another's, and a cap on attempts for a job that keeps failing.
- **The models in their own processes:** ingestion workers apart from the API, so a big upload doesn't slow everyone's answers or stop at a deploy, and the embedder and reranker behind a small model service, loaded once and on a GPU if needed, instead of a copy in every API process. Code that uses them is already handed them, so this is a new class, not a rewrite.
- **Object storage for the PDFs:** files in S3 or similar instead of the backend's local disk, served with signed URLs that still allow the range requests the PDF viewer uses.
