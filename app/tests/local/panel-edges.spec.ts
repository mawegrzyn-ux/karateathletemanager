import { test, expect } from "@playwright/test";
import { startApp } from "./app";

// An installed app on an iPhone fills the whole screen, so the clock lies over
// its top edge and the home line over its bottom one.
const CLOCK = 59;
const HOME_LINE = 34;

let app: Awaited<ReturnType<typeof startApp>>;

test.beforeAll(async () => {
  app = await startApp();
});
test.afterAll(() => app?.stop());

test("a panel keeps clear of an iPhone's clock and home line", async ({
  page,
}) => {
  const phone = await page.context().newCDPSession(page);
  await phone.send("Emulation.setSafeAreaInsetsOverride", {
    insets: { top: CLOCK, bottom: HOME_LINE },
  });
  const mia = await app.createAthlete("Mia");
  await app.createEvent("Kihon class", mia);
  await app.logIn(page, "admin@example.com");
  await page.getByRole("button", { name: /Kihon class/ }).click();

  const height = page.viewportSize()!.height;
  const panel = page.locator(".fixed.inset-0");
  const title = panel.getByRole("heading", { name: "Kihon class" });
  await expect(title).toBeInViewport();
  await expect.poll(async () => (await title.boundingBox())!.y).toBeGreaterThanOrEqual(CLOCK);
  const close = panel.getByRole("button", { name: "Close" }).first();
  expect((await close.boundingBox())!.y).toBeGreaterThanOrEqual(CLOCK);

  // The last thing in a long panel, once scrolled to the end.
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const last = panel.getByRole("button", { name: "+ Add to the timetable" });
  await last.scrollIntoViewIfNeeded();
  const box = (await last.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(height - HOME_LINE);

  // A question comes up from the bottom edge.
  await panel.getByRole("button", { name: /Delete/ }).first().click();
  const cancel = (await page.getByRole("button", { name: "Cancel" }).boundingBox())!;
  expect(cancel.y + cancel.height).toBeLessThanOrEqual(height - HOME_LINE);
});
