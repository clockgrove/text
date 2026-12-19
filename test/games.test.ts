// Games against a fake world that answers `/v1/private-games` as the engine does: only the token a game
// belongs to may read or play it. No `clockgrove world dev` here; these pin what `Games` does itself.
import { describe, expect, it } from "vitest";
import { Games } from "../src/games.ts";

const GAME = "pg-1";

function answer(inventory: string[]) {
  return {
    gameId: GAME,
    guestId: "guest-1",
    score: 3,
    turn: 4,
    outcome: "playing",
    look: {
      ok: true,
      spaceId: "landing.space.secret-vault",
      name: "Secret vault",
      description: "A vault only its player has reached.",
      exits: [{ name: "north", to: "landing.space.hall", destination: "Hall" }],
      entities: [{ id: "landing.thing.lamp", name: "Brass lamp", description: "It is dented." }],
    },
    inventory,
  };
}

/** A world whose one game belongs to `owner`; any other bearer is refused with 403. */
function world(owner: string, inventory: string[]): typeof fetch {
  return async (input, init) => {
    const url = new URL(String(input));
    const auth = new Headers(init?.headers).get("authorization");
    const json = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      });
    if (url.pathname === "/v1/private-games" && init?.method === "POST") {
      return json(200, {
        answer: answer(inventory),
        identity: { issuer: "local", subject: "guest-1" },
        token: owner,
      });
    }
    if (auth !== `Bearer ${owner}`) return json(403, { error: { code: "forbidden" } });
    if (url.pathname === `/v1/private-games/${GAME}`) return json(200, answer(inventory));
    return json(404, {});
  };
}

describe("Games", () => {
  it("answers a command it does not understand only for the game's own token", async () => {
    const games = new Games("http://world.test", world("guest-token", []));
    const started = await games.start();
    expect(started.text).toContain("Secret vault");
    for (const command of ["xyzzy", "x lamp", "use lamp"]) {
      const stranger = await games.act(GAME, command, "x");
      expect(stranger.text).not.toContain("Secret vault");
      expect(stranger.text).not.toContain("lamp");
      expect(stranger.text).toContain("not-allowed");
    }
    expect((await games.act(GAME, "xyzzy")).text).toContain("Secret vault");
  });

  it("names a carried thing it has no name for without any part of its engine id", async () => {
    const games = new Games("http://world.test", world("player-token", ["cave.fake-idol"]));
    for (const read of [games.state(GAME, "player-token"), games.act(GAME, "i", "player-token")]) {
      const { text } = await read;
      expect(text).not.toMatch(/fake|idol|cave/iu);
      expect(text).toContain("thing");
    }
  });

  it("answers a guest game's id on a restarted server with a fixed ended outcome", async () => {
    const before = new Games("http://world.test", world("guest-token", []));
    await before.start();
    const restarted = new Games("http://world.test", world("guest-token", []));
    const sentence =
      "That guest game ended when the server restarted. Start a new game to play again.";
    for (const rendered of [
      await restarted.act(GAME, "look"),
      await restarted.state(GAME),
      await restarted.why(GAME),
      await restarted.recap(GAME),
    ]) {
      expect(rendered.structured).toEqual({
        outcome: "ended",
        code: "guest-game-ended",
        message: sentence,
        reason: sentence,
      });
      expect(rendered.text).toContain(sentence);
      expect(rendered.text).not.toContain("unknown-game");
    }
  });
});
