// A short scripted session of the play view against the pinned local world: in the standalone page at
// the server's `/`, played by keyboard alone at phone width, and as an MCP App in the reference host.
// What the player perceives is made to happen in the world through the protocol (the keeper speaks), never
// by a model turn; the scene socket is cut to prove the view says so and catches up without losing events.
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import {
  actsOf,
  keeperSays,
  occurrences,
  sceneLine,
  served,
  tabTo,
  unique,
  viewOf,
} from "./harness.ts";

const BOX_DRAWING = /[─-╿]/u;
const ASCII_RULE = /[-=_+|*#]{4,}/u;

async function expectAccessible(page: Page): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map(({ id, help, nodes }) => `${id}: ${help} (${nodes.length})`)).toEqual([]);
}

test.describe("standalone page", () => {
  test.use({ viewport: { width: 390, height: 700 }, hasTouch: true });

  test("plays a live session by keyboard at phone width", async ({ page, context }) => {
    const session = served();
    const line = await sceneLine(context);
    const acts = actsOf(page);
    const view = viewOf(page);
    const transcript = async () => (await view.log.textContent()) ?? "";

    await page.goto(session.page);
    await expectAccessible(page);
    await expect(page.locator("#share")).toBeHidden();

    // Sign in by keyboard: the token is typed, never put in the URL.
    await tabTo(page, page.locator("#token"));
    await page.keyboard.type(session.player);
    await tabTo(page, page.getByRole("button", { name: "Play" }));
    await page.keyboard.press("Enter");
    expect(page.url()).not.toContain(session.player);

    await expect(view.log).toHaveCount(1);
    await expect(view.status).toHaveText("Live", { timeout: 30_000 });
    await expect(view.log).not.toBeEmpty();
    await expect(page.getByText("Outcomes cannot be re-rolled.")).toBeVisible();

    // Brief by default, more on request.
    const brief = await transcript();
    await tabTo(page, page.locator("#more"));
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await transcript()).length).toBeGreaterThan(brief.length);

    // A perception arrives as it happens, without a model turn, added whole, politely, with focus kept.
    await tabTo(page, view.input);
    await view.log.evaluate((log) => {
      const snapshots: string[] = [];
      log.journeySnapshots = snapshots;
      new log.ownerDocument.defaultView.MutationObserver(() =>
        snapshots.push(log.textContent),
      ).observe(log, { childList: true, subtree: true, characterData: true });
    });
    const actsBefore = acts.length;
    const heard = unique("The ferry is late again today");
    await keeperSays(heard);
    await expect.poll(async () => occurrences(await transcript(), heard)).toBe(1);
    expect(acts.length).toBe(actsBefore);
    await expect(view.input).toBeFocused();
    const snapshots = (await view.log.evaluate((log) => log.journeySnapshots)) as string[];
    const start = heard.slice(0, heard.length - 6);
    expect(snapshots.filter((text) => text.includes(start) && !text.includes(heard))).toEqual([]);
    await expect(view.log).toHaveAttribute("aria-live", "polite");
    await expect(page.locator('[aria-live="assertive"]')).toHaveCount(1);
    await expect(page.locator("#alert")).not.toContainText(heard);
    // biome-ignore lint/performance/useDomNodeTextContent: the rendered lines tell one entry from the next.
    const rendered = await view.log.innerText();
    const spoken = rendered.split("\n").find((text) => text.includes(heard)) ?? "";
    // live.ts writes a named speaker's line as `<person> says, "<text>"`; `mute <person>` matches that name.
    const person = /^(.+?) says, /u.exec(spoken.trim())?.[1];
    expect(person, `the keeper's line names who spoke: ${spoken}`).toBeTruthy();
    // The entry's class names the category live.ts gave the line, which its mute checkbox hides.
    const classes = (await view.entries.filter({ hasText: heard }).getAttribute("class")) ?? "";
    const category = ["speech-to-me", "nearby", "ambient", "system"].find((name) =>
      classes.split(" ").includes(name),
    );
    expect(category, `the keeper's line has a category: ${classes}`).toBeTruthy();

    // Cancel before send with Escape or the Cancel button (the text returns to the box to edit), recall
    // the last action with ArrowUp, edit it, then let it go.
    await page.keyboard.type("look");
    await page.keyboard.press("Enter");
    await expect(view.pending).toContainText("Sending “look”");
    await page.keyboard.press("Escape");
    await expect(view.pending).toBeHidden();
    await expect(view.input).toHaveValue("look");
    await page.keyboard.press("Control+A");
    await page.keyboard.type("listen");
    await page.keyboard.press("Enter");
    await expect(view.pending).toContainText("Sending “listen”");
    await tabTo(page, page.locator("#cancel"));
    await page.keyboard.press("Enter");
    await expect(view.pending).toBeHidden();
    await expect(view.input).toBeFocused();
    await expect(view.input).toHaveValue("listen");
    await page.waitForTimeout(2_000); // past the 1.5 s send window: nothing cancelled may go out
    expect(acts.slice(actsBefore)).toEqual([]);
    await page.keyboard.press("Control+A");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("ArrowUp");
    await expect(view.input).toHaveValue("listen");
    await page.keyboard.press("Control+A");
    await page.keyboard.type("look");
    const answersBeforeLook = await view.answers.count();
    await page.keyboard.press("Enter");
    await expect.poll(() => acts.slice(actsBefore)).toEqual(["look"]);
    await expect(view.answers).toHaveCount(answersBeforeLook + 1);
    await expect(view.input).toBeFocused();

    // Describe again (the last answer, at once, without the send window), longer and shorter.
    const described = async (how: "longer" | "shorter"): Promise<string> => {
      const count = await view.again.count();
      await page.keyboard.type(`describe again ${how}`);
      await page.keyboard.press("Enter");
      await expect(view.again).toHaveCount(count + 1);
      return (await view.again.last().textContent()) ?? "";
    };
    const longer = await described("longer");
    const shorter = await described("shorter");
    expect(longer.length).toBeGreaterThan(shorter.length);

    // Screen-reader mode by command.
    await page.keyboard.type("screen reader on");
    await page.keyboard.press("Enter");
    await expect(page.getByText("Screen-reader mode on.")).toBeVisible();

    // Scrolled back, new lines raise an "N new" marker instead of moving the view.
    const scrolled = view.log;
    for (let filler = 0; filler < 8; filler++) {
      if (await scrolled.evaluate((node) => node.scrollHeight > node.clientHeight + 40)) break;
      const more = unique("The keeper coils a rope");
      await keeperSays(more);
      await expect.poll(async () => occurrences(await transcript(), more)).toBe(1);
    }
    await scrolled.evaluate((node) => {
      node.scrollTop = 0;
    });
    const unseen = unique("A gull lands on the bell roof");
    await keeperSays(unseen);
    await expect.poll(async () => occurrences(await transcript(), unseen)).toBe(1);
    const marker = page.locator("#new-marker");
    await expect(marker).toBeVisible();
    await expect(marker).toHaveText(/\b\d+ new\b/u);
    expect(await scrolled.evaluate((node) => node.scrollTop)).toBeLessThan(5);
    await tabTo(page, marker);
    await page.keyboard.press("Enter");
    await expect(marker).toBeHidden();
    await expect
      .poll(() =>
        scrolled.evaluate((node) => node.scrollHeight - node.scrollTop - node.clientHeight),
      )
      .toBeLessThan(5);

    // Mute by the line's category (a checkbox, by keyboard) and by person (a command). Each muted line is
    // seen arriving (the hidden count grows) before unmuting, so the unmute cannot race the socket.
    const hiddenCount = async () =>
      Number(/^(\d+) hidden$/u.exec((await view.mutedCount.textContent()) ?? "")?.[1]);
    const nearby = page.locator(`#mute-${category}`);
    for (const id of ["#mute-speech-to-me", "#mute-nearby", "#mute-ambient", "#mute-system"])
      await expect(page.locator(id)).toHaveAttribute("type", "checkbox");
    await tabTo(page, nearby);
    await page.keyboard.press("Space");
    await expect(nearby).toBeChecked();
    const hiddenBeforeNearby = await hiddenCount();
    const mutedNearby = unique("Nobody should read this nearby line");
    await keeperSays(mutedNearby);
    await expect.poll(hiddenCount).toBeGreaterThan(hiddenBeforeNearby);
    await tabTo(page, nearby);
    await page.keyboard.press("Space");
    await expect(nearby).not.toBeChecked();
    const afterNearby = unique("The keeper whistles");
    await keeperSays(afterNearby);
    await expect.poll(async () => occurrences(await transcript(), afterNearby)).toBe(1);
    expect(occurrences(await transcript(), mutedNearby)).toBe(0);

    await tabTo(page, view.input);
    await page.keyboard.type(`mute ${person}`);
    await page.keyboard.press("Enter");
    await expect(view.notes.last()).toContainText(`Muted ${person}.`);
    const hiddenBeforePerson = await hiddenCount();
    const mutedPerson = unique("Nobody should read this from the keeper");
    await keeperSays(mutedPerson);
    await expect.poll(hiddenCount).toBeGreaterThan(hiddenBeforePerson);
    await page.keyboard.type(`unmute ${person}`);
    await page.keyboard.press("Enter");
    await expect(view.notes.last()).toContainText(`Unmuted ${person}.`);
    const afterPerson = unique("The keeper hums");
    await keeperSays(afterPerson);
    await expect.poll(async () => occurrences(await transcript(), afterPerson)).toBe(1);
    expect(occurrences(await transcript(), mutedPerson)).toBe(0);

    // The connection drops: the view says so, then catches up on return without losing events.
    await line.drop();
    await expect(view.status).toHaveText("Connection lost; catching up when it returns.");
    const missed = [unique("The river rises"), unique("The keeper rings the bell")];
    for (const text of missed) await keeperSays(text);
    for (const text of missed) expect(occurrences(await transcript(), text)).toBe(0);
    line.restore();
    await expect(view.status).toHaveText(/^Back: \d+ events? caught up\.$/u, { timeout: 45_000 });
    const caughtUp = Number(/\d+/u.exec((await view.status.textContent()) ?? "")?.[0]);
    expect(caughtUp).toBeGreaterThanOrEqual(missed.length);
    for (const text of missed)
      await expect.poll(async () => occurrences(await transcript(), text)).toBe(1);

    // Prose only, no horizontal scroll at phone width, and no accessibility violations.
    await expect(page.locator("table")).toHaveCount(0);
    // biome-ignore lint/performance/useDomNodeTextContent: what is shown, without the page's inline script.
    const shown = await page.locator("body").innerText();
    expect(shown).not.toMatch(BOX_DRAWING);
    expect(shown).not.toMatch(ASCII_RULE);
    expect(
      await page
        .locator(":root")
        .evaluate((root) => root.scrollWidth - root.ownerDocument.defaultView.innerWidth),
    ).toBeLessThanOrEqual(0);
    await expect(view.input).toBeFocused();
    await expectAccessible(page);
  });
});

test.describe("MCP App in the reference host", () => {
  test("plays inside the host and shares only when chosen", async ({ page }) => {
    const session = served();
    const acts = actsOf(page);
    await page.goto(session.host);
    await page.getByLabel("Player token").fill(session.player);
    await page.getByRole("button", { name: "Connect" }).click();

    await expect(page.locator("#host-ui")).toHaveText("ui://clockgrove/play.html");
    await expect(page.locator("#host-model-tools li")).not.toHaveCount(0);
    await expect(page.locator("#host-model-tools")).toContainText("start_game");
    await expect(page.locator("#host-model-tools")).not.toContainText("view_");

    const app = page.frameLocator("#app-frame");
    const view = viewOf(app);
    await expect(view.status).toHaveText("Live", { timeout: 30_000 });
    await expect(view.log).not.toBeEmpty();
    await expect(app.locator("#token")).toBeHidden();
    await expect(app.getByText("Outcomes cannot be re-rolled.")).toBeVisible();

    const heard = unique("The keeper waves from the jetty");
    await keeperSays(heard);
    await expect.poll(async () => occurrences((await view.log.textContent()) ?? "", heard)).toBe(1);
    await expect(page.locator("#host-calls li")).toHaveText(["start_game"]);

    await view.input.focus();
    await page.keyboard.type("look");
    await page.keyboard.press("Enter");
    await expect.poll(() => acts).toEqual(["look"]);
    await expect(view.pending).toBeHidden({ timeout: 10_000 });

    const messages = page.locator("#host-messages li");
    await expect(messages).toHaveCount(0);
    await tabTo(page, app.locator("#share"));
    await page.keyboard.press("Enter");
    await expect(messages).toHaveCount(1);
    await expect(messages).toContainText(["You: look."]);
    await expect(view.notes.last()).toHaveText("Shared to the chat.");
    await expect(page.locator("#host-calls li")).toHaveText(["start_game"]);
    await expect(page.locator("#host-errors li")).toHaveCount(0);
    await expectAccessible(page);
  });
});
