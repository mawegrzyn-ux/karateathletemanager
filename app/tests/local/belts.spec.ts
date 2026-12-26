import { test, expect, type Page } from "@playwright/test";
import { startApp } from "./app";

// An athlete's belt, drawn from their grade: in the list of athletes and on
// their profile.

let app: Awaited<ReturnType<typeof startApp>>;

test.beforeAll(async () => {
  app = await startApp();
});
test.afterAll(() => app?.stop());

async function createWithBelt(name: string, belt: string, gradeName: string) {
  const id = await app.createAthlete(name);
  const { body } = await app.api.admin.post("/admin/grades", {
    kind: "kyu",
    name: gradeName,
    belt_color: belt,
    rank_order: 50,
  });
  await app.api.admin.patch(`/athletes/${id}`, { grade_id: body.grade.id });
  return id;
}

const row = (page: Page, name: string) =>
  page.getByRole("button", { name: new RegExp(`${name} Test`) });

test("a row ends in the athlete's own belt, and says the grade", async ({
  page,
}) => {
  await createWithBelt("Bea", "black", "First black belt");
  await createWithBelt("Tom", "brown-two-stripes", "Brown with two");
  await app.createAthlete("Nia");
  await app.logIn(page, "admin@example.com");
  await page.goto(`${app.url}/athletes`);

  await expect(row(page, "Bea")).toContainText("First black belt");
  await expect(row(page, "Bea").locator("svg path").first()).toHaveAttribute(
    "fill",
    "#1c1917"
  );
  // Two pieces of tape across the end of a brown one.
  await expect(row(page, "Tom").locator("svg rect")).toHaveCount(2);
  await expect(row(page, "Nia").locator("svg")).toHaveCount(0);

  const heights = await Promise.all(
    ["Bea", "Tom", "Nia"].map(async (n) => (await row(page, n).boundingBox())!.height)
  );
  expect(new Set(heights).size).toBe(1);
});

test("the edge of the profile photo is the belt", async ({ page }) => {
  const ida = await createWithBelt("Ida", "green", "Green belt");
  await app.createAccount("ida@example.com", [ida]);
  await app.logIn(page, "ida@example.com");
  await page.goto(`${app.url}/profile`);
  await expect(page.getByText("Green belt")).toBeVisible();
  await expect(page.locator('polyline[stroke="#22c55e"]').first()).toBeAttached();
});
