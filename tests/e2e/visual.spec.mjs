import { expect, test } from '@playwright/test';
import path from 'node:path';

const signIn = async (page) => {
  await page.goto('/login');
  await page.getByPlaceholder('Enter your email').fill(process.env.FLUXONE_E2E_EMAIL);
  await page.getByPlaceholder('Enter your password').fill(process.env.FLUXONE_E2E_PASSWORD);
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
};

const screens = [
  ['overview', '/'],
  ['lead-finder', '/lead-finder'],
  ['messages-composer', '/messages'],
  ['integrations', '/integrations'],
  ['pipeline', '/pipeline'],
  ['schedule', '/schedule'],
  ['autopilot', '/autopilot'],
];

test('captures the approved FluxOne screens on desktop and mobile', async ({ page }, testInfo) => {
  await signIn(page);
  const screenshotDirectory = testInfo.outputPath('screenshots');

  for (const [name, route] of screens) {
    await page.goto(route);
    await expect(page.locator('.page-title')).toBeVisible();
    await page.screenshot({ path: path.join(screenshotDirectory, `${testInfo.project.name}-${name}.png`), fullPage: true });
  }

  if (testInfo.project.name === 'mobile-chromium') {
    const nav = page.locator('.mobile-nav');
    await expect(nav).toBeVisible();
    await page.getByRole('button', { name: 'More' }).click();
    await expect(page.getByRole('button', { name: 'Integrations' })).toBeVisible();
    await page.screenshot({ path: path.join(screenshotDirectory, `${testInfo.project.name}-mobile-navigation.png`), fullPage: true });
  }
});
