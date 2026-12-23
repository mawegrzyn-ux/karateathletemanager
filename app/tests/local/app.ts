import { expect, type Locator, type Page } from "@playwright/test";
import { preview, type PreviewServer } from "vite";
import { startApi, PASSWORD } from "../../../api/test/helpers/api.js";

// The production build from dist/, service worker included, with the real
// API on a throwaway database behind it.
export async function startApp() {
  const api = await startApi();
  let server: PreviewServer;
  try {
    // Without a club there are no event types, and so no events.
    await done(api.admin.post("/admin/clubs", { name: "Test club" }));
    server = await preview({
      logLevel: "warn",
      preview: { port: 0, proxy: { "/api": api.baseUrl } },
    });
  } catch (err) {
    await api.stop();
    throw err;
  }
  const { port } = server.httpServer.address() as { port: number };
  const url = `http://localhost:${port}`;

  return {
    api,
    url,

    async createAthlete(firstName: string): Promise<number> {
      const { athlete } = await done(
        api.admin.post("/athletes", { first_name: firstName, last_name: "Test" })
      );
      return athlete.id;
    },

    // A training session in the library, with these exercises.
    async createSession(title: string, items: object[]): Promise<number> {
      const { module } = await done(
        api.admin.post("/training-modules", { title, items })
      );
      return module.id;
    },

    // For this one athlete, today or so many days from it.
    async createEvent(
      title: string,
      athleteId: number,
      day = 0,
      fields: object = {}
    ): Promise<number> {
      const date = new Date();
      date.setDate(date.getDate() + day);
      // As the browser sees it, not in UTC.
      const localDate = date.toLocaleDateString("en-CA");
      const { event } = await done(
        api.admin.post("/events", {
          title,
          event_type: "training",
          start_date: localDate,
          end_date: localDate,
          start_time: "18:00",
          end_time: "19:00",
          athlete_ids: [athleteId],
          ...fields,
        })
      );
      return event.id;
    },

    // An account for the first athlete that is also a guardian of the rest.
    async createAccount(email: string, athleteIds: number[]) {
      const [own, ...children] = athleteIds;
      const { invite } = await done(
        api.admin.post(`/athletes/${own}/invite-link`, { email })
      );
      const { user } = await done(
        api.session().post("/auth/register", {
          invite_token: invite.token,
          password: PASSWORD,
        })
      );
      for (const id of children) {
        await api.query(
          `INSERT INTO nk_user_athletes (user_id, athlete_id, is_guardian_link)
           VALUES ($1, $2, true)`,
          [user.id, id]
        );
      }
    },

    async logIn(page: Page, email: string) {
      await page.goto(`${url}/login`);
      // An installed app has its service worker in charge from the start.
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      await page.getByLabel("Email").fill(email);
      await page.getByLabel("Password").fill(PASSWORD);
      await page.getByRole("button", { name: "Log in" }).click();
      await expect(page.getByRole("link", { name: "More" })).toBeVisible();
    },

    async stop() {
      server.httpServer.close();
      await api.stop();
    },
  };
}

// Setting up isn't what's being tested, so it either works or stops here.
async function done(request: Promise<{ status: number; body: any }>) {
  const { status, body } = await request;
  if (status >= 300) throw new Error(`${status}: ${JSON.stringify(body)}`);
  return body;
}

export async function swipeLeft(page: Page, row: Locator) {
  const { x, y } = (await row.boundingBox())!;
  await page.mouse.move(x + 100, y + 5);
  await page.mouse.down();
  await page.mouse.move(x + 15, y + 5, { steps: 5 });
  await page.mouse.up();
}

export async function scrollDownTo(page: Page, title: string) {
  await page.mouse.move(200, 400);
  await expect(async () => {
    await page.mouse.wheel(0, 600);
    await expect(page.getByText(title, { exact: true })).toBeVisible({
      timeout: 300,
    });
  }).toPass();
}
