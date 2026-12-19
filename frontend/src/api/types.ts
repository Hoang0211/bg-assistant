import type { components } from "@/api/schema";

type Schemas = components["schemas"];

/** Body of `GET /api/health`, for both the 200 and the 503 response. */
export type HealthResponse = Schemas["HealthResponse"];

/** One entry of FastAPI's 422 list for a request that fails validation: where, and what's wrong. */
export type ValidationError = Schemas["ValidationError"];

export type GameRead = Schemas["GameRead"];
export type GameCreate = Schemas["GameCreate"];
export type GameUpdate = Schemas["GameUpdate"];
export type GameCard = Schemas["GameCard"];

export type RulebookRead = Schemas["RulebookRead"];
export type RulebookUpdate = Schemas["RulebookUpdate"];
export type RulebookMarkdown = Schemas["RulebookMarkdown"];
export type RulebookMarkdownUpdate = Schemas["RulebookMarkdownUpdate"];
export type RulebookIngest = Schemas["RulebookIngest"];
export type UnreadPage = Schemas["UnreadPage"];

export type ConversationRead = Schemas["ConversationRead"];
export type ConversationCreate = Schemas["ConversationCreate"];
export type ConversationDetail = Schemas["ConversationDetail"];
export type ConversationUpdate = Schemas["ConversationUpdate"];
/** The game a chat is about and its expansions in play, as a new chat sends them. */
export type ChatScope = Pick<ConversationCreate, "game_id" | "expansion_ids">;
export type MessageSend = Schemas["MessageSend"];
export type HistoryMessage = Schemas["HistoryMessage"];
export type Citation = Schemas["Citation"];
export type WebPage = Schemas["WebPage"];
export type RecommendationResult = Schemas["RecommendationResult"];
/** A question a reply stopped on, with the options to answer it. */
export type ChatQuestion = Schemas["ClarificationEvent"];

/**
 * One server-sent event of a reply's stream. The schema can't type the stream's body (it's `unknown`
 * in `schema.d.ts`), so each parsed `data:` line is typed as this.
 */
export type ChatEvent = Schemas["ChatEvent"];
