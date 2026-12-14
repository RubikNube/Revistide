import { expect, test, type Page } from "@playwright/test";
import type { Session } from "../src/types";

async function settled(page: Page) {
  await expect(page.locator(".quiz-area")).toBeVisible();
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const root = document.querySelector(".quiz-area")!;
        const header = root.querySelector(".quiz-header")!;
        const sticky = getComputedStyle(header).position === "sticky";
        const target = sticky ? root.querySelector(".quiz-task")! : root;
        const top = sticky ? header.getBoundingClientRect().height + 12 : 12;
        return Math.abs(target.getBoundingClientRect().top - top);
      }),
    )
    .toBeLessThan(3);
}

for (const mode of ["quiz", "review"] as const) {
  test(`${mode} reveals questions, answer details and explored countries`, async ({
    page,
  }) => {
    const question = {
      id: "first",
      task_type: "country",
      prompt: "Wo liegt Deutschland?",
      options: [],
      response: null,
    };
    const session: Session = {
      id: "scroll",
      mode,
      region: "Europa",
      cursor: 0,
      completed: false,
      questions: [
        question,
        { ...question, id: "second", prompt: "Wo liegt Frankreich?" },
      ],
    };
    let nextRequests = 0;
    await page.emulateMedia({
      reducedMotion: mode === "review" ? "reduce" : "no-preference",
    });
    await page.addInitScript(() =>
      localStorage.setItem(
        "revistide.connection",
        JSON.stringify({ origin: "", token: "e2e-token" }),
      ),
    );
    await page.route("**/api/v1/sessions/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/answers")) {
        const selected = route.request().postDataJSON().selected;
        session.questions[session.cursor].response = {
          selected,
          correct: selected === "de",
          expected: "de",
          answer_label: "Deutschland",
          description: "Informationen über das gesuchte Land. ".repeat(80),
        };
      } else if (path.endsWith("/next")) {
        nextRequests++;
        session.cursor = 1;
      }
      await route.fulfill({ json: session });
    });
    await page.goto("/");
    await expect(page.locator(".mapHost svg")).toBeVisible();
    await settled(page);
    // Zooming must not start a quiz scroll.
    await page.evaluate(() => window.scrollBy(0, 60));
    const beforeZoom = await page.evaluate(() => scrollY);
    await page
      .locator(".map-shell")
      .getByRole("button", { name: /vergrößern/i })
      .dispatchEvent("click");
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(beforeZoom);

    await page.clock.install();
    await page.clock.pauseAt(new Date(Date.now() + 1000));
    // Keyboard selection follows the same path as a pointer selection.
    await page.locator('[data-feature-id="de"]').first().focus();
    await page.keyboard.press("Enter");
    const feedback = page.locator(".quiz-header > .feedback");
    await expect(feedback).toContainText("Richtig");
    await page.clock.runFor(1000);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const header = document.querySelector(".quiz-header")!;
          const top =
            getComputedStyle(header).position === "sticky"
              ? header.getBoundingClientRect().bottom + 12
              : 12;
          const rect = document
            .querySelector(".country-info")!
            .getBoundingClientRect();
          const bottom = innerHeight - 12;
          return rect.height > bottom - top
            ? Math.abs(rect.top - top)
            : Math.max(0, top - rect.top, rect.bottom - bottom);
        }),
      )
      .toBeLessThan(3);
    await expect(page.locator(".quiz-header .feedback")).toHaveCount(1);
    await expect(page.locator(".quiz-task .feedback")).toHaveCount(0);
    await expect(page.locator(".country-info h3")).toHaveText("Deutschland");
    await expect(feedback).not.toContainText("Informationen über");
    await page.clock.runFor(599);
    expect(nextRequests).toBe(0);
    await page.clock.runFor(1);
    await expect(
      page.getByRole("heading", { name: "Wo liegt Frankreich?" }),
    ).toBeFocused();
    await page.clock.resume();
    await settled(page);
    expect(nextRequests).toBe(1);

    await page.locator('[data-feature-id="fr"]').first().focus();
    await page.keyboard.press("Enter");
    await expect(feedback).toContainText(
      "Deine Antwort: Frankreich. Richtige Antwort: Deutschland.",
    );
    await page.waitForTimeout(1700);
    expect(nextRequests).toBe(1);
    await expect(page.locator(".country-info h3")).toHaveText("Deutschland");
    await page
      .getByRole("button", { name: "Länderinformationen schließen" })
      .click();
    await expect(page.locator(".country-info")).toHaveCount(0);
    await page.locator('[data-feature-id="fr"]').first().focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(".country-info h3")).toHaveText("Frankreich");
    await expect(page.locator(".country-info")).toBeInViewport({ ratio: 1 });
    await page.reload();
    await expect(feedback).toContainText(
      "Deine Antwort: Frankreich. Richtige Antwort: Deutschland.",
    );
    await expect(page.locator(".country-info h3")).toHaveText("Deutschland");
    if (test.info().project.name === "mobile")
      await expect(feedback).toBeInViewport();
    await page.screenshot({
      path: test.info().outputPath("compact-feedback.png"),
      fullPage: true,
    });
  });
}

test("city markers reveal short information boxes and return to a long next question", async ({
  page,
  request,
}) => {
  const maps = await (
    await request.get("http://127.0.0.1:3101/api/v1/maps", {
      headers: { Authorization: "Bearer e2e-token" },
    })
  ).json();
  const question = {
    id: "city",
    task_type: "point_location",
    topic: "city",
    prompt: "Wo liegt Melbourne?",
    map: maps.find((map: { id: string }) => map.id === "world"),
    point_features: [
      {
        id: "melbourne",
        label: "Melbourne",
        latitude: -37.814,
        longitude: 144.963,
      },
    ],
    options: [],
    response: null,
  };
  const session: Session = {
    id: "cities-scroll",
    mode: "quiz",
    region: "Welt",
    cursor: 0,
    completed: false,
    questions: [
      question,
      {
        ...question,
        id: "long-city",
        prompt:
          "Finde Melbourne auf der Weltkarte: Die Stadt liegt an der Südostküste des australischen Festlands.",
      },
    ],
  };
  await page.addInitScript(() =>
    localStorage.setItem(
      "revistide.connection",
      JSON.stringify({ origin: "", token: "e2e-token" }),
    ),
  );
  await page.route("**/api/v1/sessions/**", async (route) => {
    if (route.request().url().endsWith("/answers")) {
      session.questions[0].response = {
        selected: "melbourne",
        expected: "melbourne",
        correct: true,
        answer_label: "Melbourne",
        description: "Melbourne liegt in Australien.",
      };
    } else if (route.request().url().endsWith("/next")) session.cursor = 1;
    await route.fulfill({ json: session });
  });
  await page.goto("/");
  await settled(page);
  await page.locator('[data-feature-id="melbourne"]').click();
  const feedback = page.locator(".quiz-header > .feedback");
  await expect(feedback).toHaveText("Richtig! Das ist Melbourne.");
  const details = page.locator(".answer-details");
  await expect(details).toContainText("Melbourne liegt in Australien.");
  await expect(details).toBeInViewport({ ratio: 1 });
  await page.getByRole("button", { name: "Weiter", exact: true }).click();
  await expect(page.locator(".question-heading h2")).toHaveText(
    session.questions[1].prompt,
  );
  await settled(page);
});
