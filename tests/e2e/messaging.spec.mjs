import { expect, test } from '@playwright/test';

const signIn = async (page) => {
  await page.goto('/login');
  await page.getByPlaceholder('Enter your email').fill(process.env.FLUXONE_E2E_EMAIL);
  await page.getByPlaceholder('Enter your password').fill(process.env.FLUXONE_E2E_PASSWORD);
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { name: /attention today/i })).toBeVisible();
};

test.describe('FluxOne messaging shell', () => {
  test('signs in, renders the approved navigation, and keeps send gated', async ({ page }, testInfo) => {
    await signIn(page);

    if (testInfo.project.name === 'mobile-chromium') {
      const nav = page.locator('.mobile-nav');
      await expect(nav).toBeVisible();
      const box = await nav.boundingBox();
      const viewport = page.viewportSize();
      expect(box.width).toBeLessThanOrEqual(viewport.width);
      await page.getByRole('button', { name: 'More' }).click();
      await expect(page.getByRole('button', { name: 'Integrations' })).toBeVisible();
    } else {
      await expect(page.locator('.crm-sidebar')).toHaveCSS('background-color', 'rgb(10, 10, 15)');
      await expect(page.getByRole('button', { name: 'Lead Finder' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Autopilot' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Messages' })).toBeVisible();
    }
  });

  test('selects and removes a PDF attachment without enabling disconnected sending', async ({ page }) => {
    await signIn(page);
    await page.goto('/messages');
    await page.locator('.lead-option', { hasText: 'E2E Prospect' }).click();
    await expect(page.getByText('Mailbox disconnected')).toBeVisible();

    await page.locator('input[type="file"]').setInputFiles({
      name: 'mcs-test.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\nFluxOne attachment test\n%%EOF'),
    });
    await expect(page.locator('.attachment-row', { hasText: 'mcs-test.pdf' })).toBeVisible();
    await page.getByRole('button', { name: 'Remove' }).click();
    await expect(page.locator('.attachment-row')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Approve & send' })).toBeDisabled();
  });
});
