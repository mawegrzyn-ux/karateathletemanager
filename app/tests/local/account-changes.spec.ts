import { test, expect, type Page } from "@playwright/test";
import { PASSWORD } from "../../../api/test/helpers/api.js";
import { scrollDownTo, startApp, swipeLeft } from "./app";

// An account changes while the app is open: a guardian is removed from a
// child, a sign-up is approved, another phone switches profile.

let app: Awaited<ReturnType<typeof startApp>>;

test.beforeAll(async () => {
  app = await startApp();
});
test.afterAll(() => app?.stop());

// Their own profile, and the child whose schedule they're looking at.
async function openAsGuardian(page: Page, email: string) {
  const own = await app.createAthlete("Leo");
  const child = await app.createAthlete("Mika");
  await app.createEvent("Class for Leo", own);
  await app.createEvent("Class for Mika", child);
  await app.createAccount(email, [own, child]);
  await app.logIn(page, email);
  await page.request.post(`${app.url}/api/auth/switch-role`, {
    data: { role: "athlete", profile_id: child },
  });
  await page.reload();
  await expect(page.getByText("Class for Mika")).toBeVisible();

  const { body } = await app.api.admin.get(`/athletes/${child}/guardians`);
  const [guardian] = body.guardians;
  return {
    own,
    child,
    remove: async () => {
      const removed = await app.api.admin.del(
        `/athletes/${child}/guardians/${guardian.id}`
      );
      expect(removed.status).toBe(204);
    },
  };
}

test("the next tap shows who they still are", async ({ page }) => {
  const { remove } = await openAsGuardian(page, "taps@example.com");
  await remove();

  await page.getByRole("link", { name: "Athlete" }).click();
  await expect(page.getByText("Leo Test", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Back to app" }).click();
  await expect(page.getByText("Class for Leo")).toBeVisible();
  await expect(page.getByText("Class for Mika")).toHaveCount(0);
});

test("so does coming back to the app, and the child is gone from the phone", async ({
  page,
}) => {
  const { child, remove } = await openAsGuardian(page, "returns@example.com");
  await page.getByRole("link", { name: "Athlete" }).click();
  await expect(page.getByText("Mika Test", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Back to app" }).click();
  await remove();

  await comeBack(page);
  await expect(page.getByText("Class for Leo")).toBeVisible();
  await expect(page.getByText("Class for Mika")).toHaveCount(0);
  const saved = await page.evaluate(async () => {
    const cache = await caches.open("api-cache");
    return (await cache.keys()).map((request) => request.url);
  });
  expect(saved).not.toContainEqual(
    expect.stringContaining(`/api/athletes/${child}/`)
  );
});

test("a mark meant for the one child doesn't land on the other", async ({
  page,
}) => {
  const { own, child, remove } = await openAsGuardian(page, "marks@example.com");
  const both = await app.createEvent("Class for both", child);
  await app.api.admin.put(`/events/${both}/athletes`, {
    athlete_ids: [child, own],
  });
  await page.reload();
  const row = page.getByText("Class for both");
  await expect(row).toBeVisible();
  await remove();

  await swipeLeft(page, row);
  await expect(page.getByText("Class for Leo")).toBeVisible();
  await expect(page.getByText("Class for Mika")).toHaveCount(0);
  const marks = await app.api.query(
    "SELECT status FROM nk_event_athlete_status WHERE event_id = $1",
    [both]
  );
  expect(marks.filter(({ status }) => status !== "pending")).toEqual([]);
});

test("a switch on another phone doesn't mix two children's weeks", async ({
  page,
}) => {
  const { own, child } = await openAsGuardian(page, "phones@example.com");
  for (let day = 1; day <= 21; day++) {
    await app.createEvent(`Mika, day ${day}`, child, day);
    await app.createEvent(`Leo, day ${day}`, own, day);
  }
  await page.reload();
  await expect(page.getByText("Mika, day 1", { exact: true })).toBeVisible();
  await page.request.post(`${app.url}/api/auth/switch-role`, {
    data: { role: "athlete", profile_id: own },
  });

  await scrollDownTo(page, "Leo, day 1");
  await expect(page.getByText("Mika, day")).toHaveCount(0);
});

test("someone left with no profile gets back in when invited again", async ({
  page,
}) => {
  const child = await app.createAthlete("Sana");
  await app.createEvent("Class for Sana", child);
  const link = () =>
    app.api.admin
      .post(`/athletes/${child}/guardian-invite-link`)
      .then((res) => res.body.guardian_invite_token);
  await page.goto(`${app.url}/register?guardian=${await link()}`);
  await page.getByLabel("Email").fill("parent@example.com");
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Class for Sana")).toBeVisible();

  const { body } = await app.api.admin.get(`/athletes/${child}/guardians`);
  await app.api.admin.del(`/athletes/${child}/guardians/${body.guardians[0].id}`);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Almost there" })).toBeVisible();

  await page.getByRole("link", { name: "Complete your profile" }).click();
  await page.getByPlaceholder("Paste link or code").fill(await link());
  await page.getByRole("button", { name: "Link", exact: true }).click();
  await expect(page.getByText("Linked to Sana Test.")).toBeVisible();
  await expect(page.getByText("Switch profile")).toHaveCount(0);
  await page.getByRole("link", { name: "Back to app" }).click();
  await expect(page.getByText("Class for Sana")).toBeVisible();
});

test("a coach who links their children can switch to them at once", async ({
  page,
}) => {
  await openAsCoach(page, "Ken", "ken@example.com");
  await page.goto(`${app.url}/profile`);
  for (const name of ["Noa", "Ravi"]) {
    const child = await app.createAthlete(name);
    const { body } = await app.api.admin.post(
      `/athletes/${child}/guardian-invite-link`
    );
    await page
      .getByPlaceholder("Paste link or code")
      .fill(`${app.url}/register?guardian=${body.guardian_invite_token}`);
    await page.getByRole("button", { name: "Link", exact: true }).click();
    await expect(
      page.getByText(`Linked to ${name} Test. Switch to it at the top`)
    ).toBeVisible();
    await expect(page.getByText(`${name} Test (Guardian)`)).toBeVisible();
  }
});

test("nothing half typed is lost while they're still the same person", async ({
  page,
}) => {
  const child = await app.createAthlete("Lia");
  await openAsCoach(page, "Eva", "eva@example.com");
  await page.goto(`${app.url}/athletes`);
  await page.getByRole("button", { name: "Add" }).click();
  await page.getByLabel("First name").fill("Half typ");

  // On another phone they link their own child, and go on as the coach.
  const { body } = await app.api.admin.post(
    `/athletes/${child}/guardian-invite-link`
  );
  await page.request.post(`${app.url}/api/auth/link-guardian`, {
    data: { token: body.guardian_invite_token },
  });
  await comeBack(page);
  await expect(page.getByLabel("First name")).toHaveValue("Half typ");
});

test("someone approved while they fill in their profile can go on", async ({
  page,
}) => {
  await page.request.post(`${app.url}/api/auth/register`, {
    data: { email: "aiko@example.com", password: PASSWORD, wants_athlete: true },
  });
  await page.goto(app.url);
  await page.getByRole("link", { name: "Complete your profile" }).click();
  await page.getByLabel("First name").fill("Aiko");

  const { body } = await app.api.admin.get("/admin/users");
  const { id } = body.users.find(
    (user: { email: string }) => user.email === "aiko@example.com"
  );
  await app.api.admin.patch(`/admin/users/${id}`, { status: "active" });
  await comeBack(page);
  // They're in, and the form is still open with what they had typed.
  await expect(page.getByRole("link", { name: "Back to app" })).toBeVisible();
  await expect(page.locator("form").getByLabel("First name")).toHaveValue("Aiko");
});

test("removing a guardian takes the link off the screen too", async ({ page }) => {
  const child = await app.createAthlete("Pia");
  const { body } = await app.api.admin.post(
    `/athletes/${child}/guardian-invite-link`
  );
  await app.api.session().post("/auth/register", {
    email: "pias-parent@example.com",
    password: PASSWORD,
    guardian_invite_token: body.guardian_invite_token,
  });
  await openAsCoach(page, "Ada", "ada@example.com");
  await page.goto(`${app.url}/athletes`);
  await page.getByRole("button", { name: "Pia Test" }).click();
  const link = page.locator(`input[value$="${body.guardian_invite_token}"]`);
  await expect(link).toBeVisible();

  await page.getByRole("button", { name: "Remove" }).click();
  // Only the link goes, not the person.
  await expect(page.getByText(/^Remove .+ as guardian\?/)).toBeVisible();
  await page.getByText("Remove", { exact: true }).click();
  await expect(page.getByText("pias-parent@example.com")).toHaveCount(0);
  await expect(link).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Create link" })).toBeVisible();
});

async function openAsCoach(page: Page, name: string, email: string) {
  const { body } = await app.api.admin.post("/admin/coaches", {
    first_name: name,
    last_name: "Test",
  });
  const { body: invited } = await app.api.admin.post(
    `/admin/coaches/${body.coach.id}/invite-link`,
    { email }
  );
  await page.request.post(`${app.url}/api/auth/register`, {
    data: { invite_token: invited.invite.token, password: PASSWORD },
  });
}

// What a phone does when the app is opened from the background.
async function comeBack(page: Page) {
  const checked = page.waitForResponse("**/api/auth/me");
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange"))
  );
  await checked;
}
