import { expect, type Page } from "@playwright/test";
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

    // For this one athlete, today or so many days from it.
    async createEvent(title: string, athleteId: number, day = 0): Promise<number> {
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
      await expect(page.getByText(/^Today/)).toBeVisible();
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
