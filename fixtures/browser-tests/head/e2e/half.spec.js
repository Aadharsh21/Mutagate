import { expect, test } from "@playwright/test";

test("shows the half", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("2")).toBeVisible();
});
