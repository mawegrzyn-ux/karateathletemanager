import { test, expect, type Page } from "@playwright/test";
import { startApp } from "./app";

// Whoever opens a link sees whose account it is for, and then the form.

let app: Awaited<ReturnType<typeof startApp>>;

test.beforeAll(async () => {
  app = await startApp();
});
test.afterAll(() => app?.stop());

async function createAccount(page: Page, password = "password123") {
  await page.getByLabel("Password (8 characters or more)").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
}

test("an invite names the person, and leads to their schedule", async ({
  page,
}) => {
  const mia = await app.createAthlete("Mia");
  await app.createEvent("Class for Mia", mia);
  const { body } = await app.api.admin.post(`/athletes/${mia}/invite-link`, {
    email: "mia@example.com",
  });
  await page.goto(`${app.url}/register?invite=${body.invite.token}`);
  await expect(page.getByRole("heading", { name: "Mia Test" })).toBeVisible();
  await expect(page.getByText("creating an account as an athlete")).toBeVisible();
  await createAccount(page);
  await expect(page.getByText("Class for Mia")).toBeVisible();
});

test("a guardian's link names the child", async ({ page }) => {
  const leo = await app.createAthlete("Leo");
  const { body } = await app.api.admin.post(
    `/athletes/${leo}/guardian-invite-link`
  );
  await page.goto(`${app.url}/register?guardian=${body.guardian_invite_token}`);
  await expect(
    page.getByRole("heading", { name: "Leo Test's guardian" })
  ).toBeVisible();
  await expect(page.getByText("full access to Leo's profile")).toBeVisible();
});

test("a club's link names the club, and says that it has to approve", async ({
  page,
}) => {
  const [club] = (await app.api.admin.get("/admin/clubs")).body.clubs;
  const { body } = await app.api.admin.post(`/admin/clubs/${club.id}/join-link`);
  await page.goto(`${app.url}/register?join=${body.join_token}`);
  await expect(
    page.getByRole("heading", { name: "Join Test club" })
  ).toBeVisible();
  await expect(page.getByText("The club approves new accounts")).toBeVisible();
  await expect(page.getByText("I'm joining as")).toHaveCount(0);

  await page.getByLabel("Email").fill("new@example.com");
  await createAccount(page);
  await expect(page.getByRole("heading", { name: "Almost there" })).toBeVisible();
});
