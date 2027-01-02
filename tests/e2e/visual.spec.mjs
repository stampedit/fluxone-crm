import { expect, test } from '@playwright/test';
import path from 'node:path';

const signIn = async (page) => {
  await page.goto('/login');
  await page.getByPlaceholder('Enter your email').fill(process.env.FLUXONE_E2E_EMAIL);
  await page.getByPlaceholder('Enter your password').fill(process.env.FLUXONE_E2E_PASSWORD);
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { name: /attention today/i })).toBeVisible();
};

const screens = [
  ['overview', '/', /attention today/i],
  ['lead-finder', '/lead-finder', 'Lead Finder'],
  ['messages-composer', '/messages', 'Messages', '.lead-option'],
  ['integrations', '/integrations', 'Integrations'],
  ['pipeline', '/pipeline', 'Lead Pipeline'],
  ['schedule', '/schedule', 'Schedule'],
  ['autopilot', '/autopilot', 'Autopilot', '.autopilot-tabs'],
];

test('captures the approved FluxOne screens on desktop and mobile', async ({ page }, testInfo) => {
  await signIn(page);
  const screenshotDirectory = testInfo.outputPath('screenshots');
  const isMobile = testInfo.project.name === 'mobile-chromium';

  if (isMobile) await page.getByRole('button', { name: 'More' }).click();
  const themeScope = isMobile ? page.locator('.mobile-more-panel') : page.locator('.crm-sidebar');
  const themeToggle = themeScope.locator('.theme-toggle');
  await expect(themeToggle).toBeVisible();
  await themeToggle.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await themeToggle.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.screenshot({ path: path.join(screenshotDirectory, `${testInfo.project.name}-overview-dark.png`), fullPage: true });
  await themeToggle.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme-mode', 'system');
  if (isMobile) await page.getByRole('button', { name: 'Close' }).click();

  for (const [name, route, heading, readySelector] of screens) {
    await page.goto(route);
    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
    if (name === 'overview') {
      await expect(page.getByRole('button', { name: /Find leads/i })).toBeVisible();
      await expect(page.getByText(/Metrics generated from live workspace data/i)).toBeVisible();
      await expect(page.getByText(/Won monthly recurring revenue/i)).toBeVisible();
    }
    if (readySelector) await expect(page.locator(readySelector)).toBeVisible();
    if (name === 'messages-composer') {
      await page.locator('.lead-option').first().click();
      await expect(page.locator('.composer-card')).toBeVisible();
    }
    await page.screenshot({ path: path.join(screenshotDirectory, `${testInfo.project.name}-${name}.png`), fullPage: true });
    if (name === 'autopilot') {
      for (const tab of ['Queue', 'Drafts', 'Replies', 'Activity']) {
        await page.getByRole('button', { name: tab }).click();
        await expect(page.getByRole('button', { name: tab })).toHaveClass(/btn-primary/);
        await page.screenshot({ path: path.join(screenshotDirectory, `${testInfo.project.name}-autopilot-${tab.toLowerCase()}.png`), fullPage: true });
      }
    }
  }

  if (testInfo.project.name === 'mobile-chromium') {
    const nav = page.locator('.mobile-nav');
    await expect(nav).toBeVisible();
    await page.getByRole('button', { name: 'More' }).click();
    await expect(page.getByRole('button', { name: 'Integrations' })).toBeVisible();
    await page.screenshot({ path: path.join(screenshotDirectory, `${testInfo.project.name}-mobile-navigation.png`), fullPage: true });
  }
});
