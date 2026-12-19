import type {
  ChatEvent,
  Citation,
  ConversationDetail,
  ConversationRead,
  GameCard,
  GameRead,
  HistoryMessage,
  RulebookRead,
} from "@/api/types";

// One small library that every mock answers from, so ids and names agree across endpoints: Catan has
// an expansion and two rulebooks, Azul has a failed and a waiting rulebook, Pandemic has none.

const CREATED = "2026-11-20T10:00:00Z";

// Each list is in the order the backend sends it: games by name, rulebooks by game name then file
// name, conversations the most recently used first.

export const games: GameRead[] = [
  {
    id: 3,
    name: "Azul",
    description: "Draft coloured tiles to decorate a palace wall.",
    is_expansion: false,
    base_game_id: null,
    min_players: 2,
    max_players: 4,
    min_age: 8,
    min_play_time_minutes: 30,
    max_play_time_minutes: 45,
    year: 2017,
    genres: ["abstract", "family"],
    publisher: null,
    created_at: CREATED,
    updated_at: CREATED,
  },
  {
    id: 1,
    name: "Catan",
    description: "Settle an island, trade resources and build roads, settlements and cities.",
    is_expansion: false,
    base_game_id: null,
    min_players: 3,
    max_players: 4,
    min_age: 10,
    min_play_time_minutes: 60,
    max_play_time_minutes: 120,
    year: 1995,
    genres: ["strategy", "trading"],
    publisher: "Kosmos",
    created_at: CREATED,
    updated_at: CREATED,
  },
  {
    id: 2,
    name: "Catan: Seafarers",
    description: "Adds ships and islands to explore.",
    is_expansion: true,
    base_game_id: 1,
    min_players: 3,
    max_players: 4,
    min_age: 10,
    min_play_time_minutes: 60,
    max_play_time_minutes: 120,
    year: 1997,
    genres: ["strategy"],
    publisher: "Kosmos",
    created_at: CREATED,
    updated_at: CREATED,
  },
  {
    id: 4,
    name: "Pandemic",
    description: null,
    is_expansion: false,
    base_game_id: null,
    min_players: 2,
    max_players: 4,
    min_age: 8,
    min_play_time_minutes: 45,
    max_play_time_minutes: 45,
    year: null,
    genres: ["cooperative"],
    publisher: null,
    created_at: CREATED,
    updated_at: CREATED,
  },
];

export const rulebooks: RulebookRead[] = [
  {
    id: 4,
    game_id: 3,
    game_name: "Azul",
    filename: "azul-rules.pdf",
    page_count: 8,
    // Page 3's reply was cut off, then the model couldn't be reached from page 6 on.
    status: "incomplete",
    error: "Connection error.",
    parse_report: null,
    unread_page_count: 4,
    created_at: CREATED,
    updated_at: CREATED,
  },
  {
    id: 5,
    game_id: 3,
    game_name: "Azul",
    filename: "azul-summary.pdf",
    page_count: 2,
    status: "uploaded",
    error: null,
    parse_report: null,
    unread_page_count: 0,
    created_at: CREATED,
    updated_at: CREATED,
  },
  {
    id: 2,
    game_id: 1,
    game_name: "Catan",
    filename: "catan-almanac.pdf",
    page_count: 12,
    status: "processing",
    error: null,
    parse_report: null,
    unread_page_count: 0,
    created_at: CREATED,
    updated_at: CREATED,
  },
  {
    id: 1,
    game_id: 1,
    game_name: "Catan",
    filename: "catan-rules.pdf",
    page_count: 16,
    status: "ready",
    error: null,
    parse_report: { chunk_count: 48, empty_pages: [] },
    unread_page_count: 0,
    created_at: CREATED,
    updated_at: CREATED,
  },
  {
    id: 3,
    game_id: 2,
    game_name: "Catan: Seafarers",
    filename: "seafarers-rules.pdf",
    page_count: 8,
    status: "ready",
    error: null,
    // A blank back cover: ready, with a warning for page 8.
    parse_report: { chunk_count: 20, empty_pages: [8] },
    unread_page_count: 0,
    created_at: CREATED,
    updated_at: CREATED,
  },
];

/** What a failed index says when the embedding model can't be loaded: no fixture has failed. */
export const INDEX_ERROR =
  "We couldn't connect to 'https://huggingface.co' to load the files, and couldn't find them " +
  "in the cached files.";

const BLANK = "<!-- blank -->";

/** Markdown as the parser stores it: a `<!-- page N -->` line before each page, an unread page bare. */
function byPage(pages: string[]): string {
  return pages
    .map((text, index) => `<!-- page ${index + 1} -->\n${text ? `\n${text}\n` : ""}`)
    .join("\n");
}

const ROBBER_RULE =
  "When a 7 is rolled, nobody collects resources. Every player with more than 7 cards discards " +
  "half of them, then you move the robber to a new hex and steal a card from a player there.";

/**
 * Each rulebook's Markdown as its GET returns it, by rulebook id; the ones waiting to be parsed
 * have none to show yet.
 */
export const rulebookMarkdown: Record<number, string> = {
  // Incomplete: page 3 and pages 6 to 8 aren't read.
  4: byPage([
    "# Azul\n\n## Components\n\n- 100 tiles\n- 4 player boards",
    "## Setup\n\nPlace the factory displays in a circle.",
    "",
    "## Gameplay\n\nPick all tiles of one color from a factory display.",
    "## Scoring\n\nEach tile placed on the wall scores at once.",
    "",
    "",
    "",
  ]),
  1: byPage(
    Array.from({ length: 16 }, (_, index) => {
      const page = index + 1;
      if (page === 1) {
        return "# Catan\n\n## Components\n\n- 19 terrain hexes\n- 95 resource cards";
      }
      if (page === 8) {
        return `## Turn Overview\n\n### Rolling a 7\n\n${ROBBER_RULE}`;
      }
      return `## Section ${page}\n\nThe rules on page ${page}.`;
    }),
  ),
  // Page 8 is the blank back cover its parse report warns about.
  3: byPage([
    "# Catan: Seafarers\n\n## Ships\n\nA ship is built on an edge between a sea hex and another hex.",
    ...Array.from({ length: 6 }, (_, index) => `## Scenario ${index + 1}\n\nSet up the islands.`),
    BLANK,
  ]),
};

/**
 * Why the model's last try at a page failed, by rulebook id and page. Azul's pages 6 to 8 have
 * none: its parse stopped before trying them.
 */
export const rulebookPageErrors: Record<number, Record<number, string>> = {
  4: { 3: "the reply was cut off at 4000 output tokens" },
};

function card(game: GameRead): GameCard {
  return {
    id: game.id,
    name: game.name,
    is_expansion: game.is_expansion,
    min_players: game.min_players ?? null,
    max_players: game.max_players ?? null,
    min_play_time_minutes: game.min_play_time_minutes ?? null,
    max_play_time_minutes: game.max_play_time_minutes ?? null,
    min_age: game.min_age ?? null,
    genres: game.genres,
    description: game.description ?? null,
  };
}

const robberCitation: Citation = {
  chunk_id: 31,
  rulebook_id: 1,
  game_name: "Catan",
  section_path: "Turn Overview > Rolling a 7",
  page_start: 8,
  page_end: 8,
};

const ROBBER_ANSWER =
  "When a 7 is rolled, nobody collects resources. Every player with more than 7 cards discards " +
  "half of them, then you move the robber to a new hex and steal a card from a player there " +
  "[Catan p. 8].";

// The backend's `WEB_LABEL`, which starts every answer from the web.
const WEB_LABEL = "From the web, not your rulebook:\n\n";

const WEB_ANSWER = "Yes: you may move the robber next to them, but you steal nothing.";

const RECOMMENDATION_ANSWER =
  "Azul plays in 30 to 45 minutes and works well with two. Pandemic is a cooperative option at " +
  "45 minutes.";

const recommendedGames = games.filter((game) => ["Azul", "Pandemic"].includes(game.name)).map(card);

export const whichGame = {
  type: "clarification",
  question:
    "Which game do you mean? Setup is different in each, so I want to look in the right rulebook.",
  options: ["Catan", "Azul", "Pandemic"],
  multiple: false,
} as const satisfies ChatEvent;

/** The sidebar's list, the most recently used first. */
export const conversations: ConversationRead[] = [
  { id: 3, title: "How does the robber work?", updated_at: "2026-12-05T18:30:00Z" },
  { id: 2, title: "A game for two under an hour", updated_at: "2026-12-04T20:10:00Z" },
  { id: 1, title: "How do I set up the board?", updated_at: "2026-12-03T09:15:00Z" },
];

/** Each conversation opened again: a rules answer and a web answer, recommendations, a waiting question. */
export const conversationDetails: ConversationDetail[] = [
  {
    ...conversations[0],
    game_id: 1,
    expansion_ids: [],
    messages: [
      { role: "user", text: "How does the robber work?", citations: [], web_sources: [] },
      { role: "assistant", text: ROBBER_ANSWER, citations: [robberCitation], web_sources: [] },
      {
        role: "user",
        text: "Is there an official ruling on robbing a player with no cards?",
        citations: [],
        web_sources: [],
      },
      {
        role: "assistant",
        text: WEB_LABEL + WEB_ANSWER,
        citations: [],
        web_sources: [{ title: "Catan FAQ", url: "https://example.com/catan-faq" }],
      },
    ],
    question: null,
  },
  {
    ...conversations[1],
    game_id: null,
    expansion_ids: [],
    messages: [
      { role: "user", text: "A game for two under an hour?", citations: [], web_sources: [] },
      {
        role: "assistant",
        text: RECOMMENDATION_ANSWER,
        citations: [],
        web_sources: [],
        recommendations: { games: recommendedGames, total: 2, relaxed: [] },
      },
    ],
    question: null,
  },
  {
    ...conversations[2],
    game_id: null,
    expansion_ids: [],
    messages: [
      { role: "user", text: "How do I set up the board?", citations: [], web_sources: [] },
    ],
    question: whichGame,
  },
];

/** A reply's text as the stream sends it: a few words per token event. */
function tokens(text: string): ChatEvent[] {
  return (text.match(/\S+\s*/g) ?? []).map((word) => ({ type: "token", text: word }));
}

/** Scripted replies for `POST /api/chat/{id}/messages`, one per kind of answer the UI shows. */
export const replies = {
  rulesAnswer: [
    { type: "route", route: "rules_question" },
    { type: "tool_call", name: "find_games", args: { query: "catan" } },
    {
      type: "tool_call",
      name: "search_rules",
      args: { game_id: 1, expansion_ids: [], query: "rolling a 7 robber" },
    },
    { type: "citations", citations: [robberCitation] },
    ...tokens(ROBBER_ANSWER),
    { type: "done" },
  ],
  recommendation: [
    { type: "route", route: "recommendation" },
    { type: "recommendations", games: recommendedGames, total: 2, relaxed: [] },
    ...tokens(RECOMMENDATION_ANSWER),
    { type: "done" },
  ],
  /** A question the run stopped on; the next message answers it. */
  clarification: [{ type: "route", route: "rules_question" }, whichGame, { type: "done" }],
  /** The reply to the web-search offer: no route event, since an answer to a question skips the router. */
  webAnswer: [
    { type: "token", text: WEB_LABEL },
    ...tokens(WEB_ANSWER),
    { type: "web_sources", pages: [{ title: "Catan FAQ", url: "https://example.com/catan-faq" }] },
    { type: "done" },
  ],
  /** The run failed during a lookup, before writing anything: the stream ends with an error event. */
  error: [
    { type: "route", route: "rules_question" },
    { type: "tool_call", name: "find_games", args: { query: "catan" } },
    { type: "error", message: "Something went wrong. Try again." },
  ],
  /** The connection dropped during a lookup: the stream ends with neither done nor error. */
  cutOff: [
    { type: "route", route: "rules_question" },
    { type: "tool_call", name: "find_games", args: { query: "catan" } },
  ],
} satisfies Record<string, ChatEvent[]>;

/**
 * The scripted replies that end with an answer, as the backend saves them: what a chat fetched again
 * once the reply has ended shows in its place.
 */
export const savedReplies = {
  rulesAnswer: [
    { role: "assistant", text: ROBBER_ANSWER, citations: [robberCitation], web_sources: [] },
  ],
  recommendation: [
    {
      role: "assistant",
      text: RECOMMENDATION_ANSWER,
      citations: [],
      web_sources: [],
      recommendations: { games: recommendedGames, total: 2, relaxed: [] },
    },
  ],
} satisfies Record<string, HistoryMessage[]>;
