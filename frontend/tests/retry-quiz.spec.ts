import { expect, test } from "@playwright/test";
import type { Collection, Session } from "../src/types";

test("retries only remaining quiz misses and keeps the original setup", async ({
  page,
  request,
}) => {
  const api = "http://127.0.0.1:3101/api/v1";
  const headers = { Authorization: "Bearer e2e-token" };
  const active: Session | null = await (
    await request.get(`${api}/sessions/active`, { headers })
  ).json();
  if (active) await request.delete(`${api}/sessions/${active.id}`, { headers });

  const questions = [
    { id: "fr", question: "Hauptstadt Frankreichs?", answer: "Paris" },
    { id: "de", question: "Hauptstadt Deutschlands?", answer: "Berlin" },
    { id: "it", question: "Hauptstadt Italiens?", answer: "Rom" },
  ];
  const created = await request.post(`${api}/collections`, {
    headers,
    data: {
      schema_version: 1,
      task_type: "multiple_choice",
      title: "Testliste für Fehlerübungen",
      answer_style: "typed",
      items: questions,
    },
  });
  expect(created.status()).toBe(201);
  const collection: Collection = await created.json();

  try {
    await page.addInitScript(() =>
      localStorage.setItem(
        "revistide.connection",
        JSON.stringify({ origin: "", token: "e2e-token" }),
      ),
    );
    await page.goto("/");
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    const title = page.locator(".question-heading h2");
    const result = page.locator(".results");
    const source = page.getByRole("combobox", { name: "Thema", exact: true });
    const count = page.getByRole("spinbutton", { name: "Anzahl der Fragen" });
    const answerRound = async (length: number, wrongIds: string[]) => {
      const seen = [];
      for (let index = 0; index < length; index++) {
        await expect(title).toBeVisible();
        const prompt = await title.innerText();
        const question = questions.find((item) => item.question === prompt);
        expect(question).toBeDefined();
        seen.push(question!.id);
        const wrong = wrongIds.includes(question!.id);
        await page
          .getByLabel("Deine Antwort")
          .fill(wrong ? "Oslo" : question!.answer);
        await button("Antwort prüfen").click();
        if (wrong) {
          await button(
            index + 1 === length ? "Ergebnis ansehen" : "Weiter",
          ).click();
        }
        if (index + 1 < length) await expect(title).not.toHaveText(prompt);
      }
      await expect(result).toBeVisible();
      return seen.sort();
    };

    await button("Quiz").click();
    await source.selectOption(collection.id);
    await count.fill("3");
    await button("Quiz starten").click();
    expect(await answerRound(3, ["fr", "it"])).toEqual(["de", "fr", "it"]);
    await expect(result.locator(".result-score")).toHaveText("1 / 3");
    await page.route("**/api/v1/sessions/*/retry", (route) => route.abort(), {
      times: 1,
    });
    await button("Fehler wiederholen (2)").click();
    await expect(result.getByRole("alert")).toContainText(
      "Backend nicht erreichbar",
    );
    await button("Fehler wiederholen (2)").click();
    await expect(page.locator(".round-meta")).toHaveText("Fehlerübung · 1 / 2");
    const firstPrompt = await title.innerText();
    await page.reload();
    await expect(title).toHaveText(firstPrompt);
    expect(await answerRound(2, ["it"])).toEqual(["fr", "it"]);

    await button("Fehler wiederholen (1)").click();
    await expect(page.locator(".round-meta")).toHaveText("Fehlerübung · 1 / 1");
    expect(await answerRound(1, [])).toEqual(["it"]);
    await expect(
      result.getByRole("button", { name: /Fehler wiederholen/ }),
    ).toHaveCount(0);
    await button("Neue Runde").click();
    await expect(source).toHaveValue(collection.id);
    await expect(count).toHaveValue("3");
  } finally {
    await request.delete(`${api}/collections/${collection.id}`, { headers });
  }
});
