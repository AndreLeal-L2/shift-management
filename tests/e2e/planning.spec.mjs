import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route("https://**/*", (route) => route.abort());
});

test("manager plans, prints and publishes; staff sees only personal shifts", async ({ page }) => {
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto("/?demo=1");
  await expect(page.locator("#demo-banner")).toBeVisible();
  const schedule = page.getByRole("table", { name: "Escala semanal" });
  await expect(schedule).toBeVisible();
  await expect(schedule.getByRole("columnheader", { name: "Turno de dia" })).toBeVisible();
  await expect(schedule.getByText("Catarina Demo", { exact: true }).first()).toBeVisible();
  await expect(schedule.locator("input, [data-drag-shift], [data-remove-from-schedule]")).toHaveCount(0);
  await expect(schedule).not.toContainText("€");
  if (process.env.E2E_ARTIFACTS) {
    await page.screenshot({
      path: process.env.E2E_ARTIFACTS + "/demo-planning.png",
      fullPage: true,
      animations: "disabled",
    });
    await page.getByText("Preferências", { exact: true }).click();
    await page.locator(".topbar [data-theme-choice]").selectOption("dark");
    await page.getByText("Preferências", { exact: true }).click();
    await page.screenshot({
      path: process.env.E2E_ARTIFACTS + "/demo-dark.png",
      fullPage: true,
      animations: "disabled",
    });
  }
  await page.locator("#publish-schedule").click();
  await expect(page.locator("#schedule-feedback")).toContainText("Escala publicada");

  await page.evaluate(() => {
    window.print = () => {};
  });
  await page.getByText("Mais opções", { exact: true }).click();
  await page.locator("#schedule-pdf").click();
  await page.emulateMedia({ media: "print" });
  await expect(page.locator("#schedule-print")).toContainText("Relleno Demo");
  await expect(page.locator("#schedule-print table tbody tr").first()).toBeVisible();
  if (process.env.E2E_ARTIFACTS)
    await page.pdf({ path: process.env.E2E_ARTIFACTS + "/demo-schedule.pdf", preferCSSPageSize: true });
  await page.emulateMedia({ media: "screen" });

  await page.locator("#establishment-select").selectOption({ label: "Área individual · Demo" });
  await expect(page.locator("#employee-portal")).toBeVisible();
  await expect(page.locator("#schedule-grid")).toBeHidden();
  await expect(page.getByRole("button", { name: /marcar como lida/i })).toBeVisible();
  await page.getByRole("button", { name: /marcar como lida/i }).click();
  await expect(page.getByRole("button", { name: /marcar como lida/i })).toBeHidden();
  expect(pageErrors).toEqual([]);
});

test("manager switches shops and registers a holiday", async ({ page }) => {
  await page.goto("/?demo=1");
  await page.locator("#establishment-select").selectOption({ label: "Relleno Demo · Sul" });
  await page.getByRole("link", { name: "Regras" }).click();
  const week = await page.locator("#schedule-week").inputValue();
  await page.locator("#exception-start").fill(week);
  await page.locator("#exception-end").fill(week);
  await page.locator("#exception-label").fill("Encerramento de teste");
  await page.getByRole("button", { name: "Guardar no calendário" }).click();
  await expect(page.locator("#calendar-exceptions")).toContainText("Encerramento de teste");
  await page.locator("#establishment-select").selectOption({ label: "Relleno Demo · Norte" });
  await expect(page.locator("#calendar-exceptions")).not.toContainText("Encerramento de teste");
});

test("demo screenshot contains only fictional team members", async ({ page }) => {
  await page.goto("/?demo=1");
  await page.getByRole("link", { name: "Equipa" }).click();
  await expect(page.locator("#team-grid").getByText("Alice Demo", { exact: true })).toBeVisible();
  if (process.env.E2E_ARTIFACTS)
    await page.screenshot({
      path: process.env.E2E_ARTIFACTS + "/demo-team.png",
      fullPage: true,
      animations: "disabled",
    });
});

test("English controls and dark mode are accessible and persist on reload", async ({ page }) => {
  await page.goto("/?demo=1");
  await page.getByText("Preferências", { exact: true }).click();
  await page.locator(".topbar [data-language]").selectOption("en");
  await expect(page.getByRole("link", { name: "Team" })).toBeVisible();
  await page.locator(".topbar [data-theme-choice]").selectOption("dark");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(page.getByRole("link", { name: "Team" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("a manager can drag a shift without losing its assignment", async ({ page }) => {
  await page.goto("/?demo=1");
  await page.getByRole("button", { name: "Editar turnos", exact: true }).click();
  const source = page.locator('[data-drag-shift^="seg:day:"][aria-label="Mover Catarina Demo"]');
  const target = page.locator('[data-shift-target="seg:night"]');
  await expect(source).toBeVisible();
  await source.dragTo(target.locator(".shift-title"));
  await expect(target.getByRole("button", { name: "Mover Catarina Demo", exact: true })).toBeVisible();
  await expect(source).toHaveCount(0);
  await target.getByRole("button", { name: "Mover Catarina Demo", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.locator("#move-shift-destination").selectOption("seg:day");
  await page.getByRole("button", { name: "Mover", exact: true }).click();
  await expect(source).toBeVisible();
  await page.getByRole("button", { name: "Concluir edição", exact: true }).click();
  await expect(source).toHaveCount(0);
});

test("the mobile schedule starts with one day and can show a compact week without horizontal scrolling", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?demo=1");
  const grid = page.locator("#schedule-grid");
  await expect(grid.getByRole("heading", { name: "Segunda" })).toBeVisible();
  await expect(grid.locator('input[type="time"]')).toHaveCount(0);
  if (process.env.E2E_ARTIFACTS) {
    await page.screenshot({
      path: process.env.E2E_ARTIFACTS + "/demo-mobile.png",
      fullPage: true,
      animations: "disabled",
    });
  }
  await page.locator("#view-mode-toggle").getByRole("button", { name: "Semana" }).click();
  const week = grid.getByRole("table", { name: "Escala semanal" });
  await expect(week.locator("tbody tr")).toHaveCount(7);
  expect(await week.evaluate((table) => table.getBoundingClientRect().right)).toBeLessThanOrEqual(390);
  await week.getByRole("button", { name: "Abrir Terça" }).click();
  await expect(grid.getByRole("heading", { name: "Terça" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Navegação principal" })).toHaveCSS("position", "static");
});
