import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { GameCard } from "@/api/types";
import { RecommendationCards } from "@/features/chat/components/recommendation-cards";
import { conversationDetails } from "@/mocks/fixtures";

const [azul] = conversationDetails[1].messages[1].recommendations!.games;

describe("RecommendationCards", () => {
  it("shows each game with its facts and genres, linking to its page in a new tab", () => {
    render(<RecommendationCards games={[azul]} />);

    const link = screen.getByRole("link", { name: "Azul" });
    expect(link).toHaveAttribute("href", "/games/3");
    expect(link).toHaveAttribute("target", "_blank");
    expect(screen.getByText("2–4 players · 30–45 min · Age 8+")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Genres" })).toHaveTextContent("abstract");
  });

  it("leaves out the facts line of a game whose facts are unknown", () => {
    const unknown: GameCard = {
      ...azul,
      min_players: null,
      max_players: null,
      min_play_time_minutes: null,
      max_play_time_minutes: null,
      min_age: null,
    };
    render(<RecommendationCards games={[unknown]} />);

    expect(screen.getByRole("link", { name: "Azul" })).toBeInTheDocument();
    expect(screen.queryByText(/players|min|Age/)).not.toBeInTheDocument();
  });
});
