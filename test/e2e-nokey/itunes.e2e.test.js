const { test, expect } = require('@playwright/test');

test.describe('iTunes Search API Integration', () => {
  test.describe.configure({ mode: 'serial' });
  let sharedPage;

  test.beforeAll(async ({ browser }) => {
    sharedPage = await browser.newPage();
    await sharedPage.goto('/api/itunes');
    await sharedPage.waitForLoadState('networkidle');
  });

  test.afterAll(async () => {
    if (sharedPage) await sharedPage.close();
  });

  test('should render basic page content', async () => {
    await expect(sharedPage).toHaveTitle(/iTunes Search API/);
    await expect(sharedPage.locator('h2')).toContainText('iTunes Search API');
    await expect(sharedPage.locator('a[href="https://performance-partners.apple.com/search-api"]')).toHaveAttribute('target', '_blank');

    const artistLink = sharedPage.locator('h3 a');
    await expect(artistLink).toContainText('Taylor Swift');
    await expect(artistLink).toHaveAttribute('href', /^https:\/\/music\.apple\.com\//);
    await expect(sharedPage.locator('img[alt="Listen on Apple Music"]')).toBeVisible();
  });

  test('should display albums with artwork and details', async () => {
    await expect(sharedPage.locator('h4', { hasText: 'Albums' })).toBeVisible();
    const albumImages = sharedPage.locator('img[alt^="Cover of "]');
    expect(await albumImages.count()).toBeGreaterThan(0);
    await expect(albumImages.first()).toHaveAttribute('src', /^https:\/\/.*300x300bb/);
    await expect(sharedPage.locator('.small.text-muted').first()).toContainText(/^\d{4} · \d+ tracks/);
  });

  test('should display songs with previews', async () => {
    await expect(sharedPage.locator('h4', { hasText: 'Songs' })).toBeVisible();

    const songItems = sharedPage.locator('.list-group-item');
    const songCount = await songItems.count();
    expect(songCount).toBeGreaterThan(0);
    expect(songCount).toBeLessThanOrEqual(10);

    const firstSong = songItems.first();
    await expect(firstSong.locator('a')).toHaveAttribute('href', /^https:\/\/music\.apple\.com\//);
    // Album · release year · length
    await expect(firstSong.locator('.small.text-muted')).toHaveText(/^.+ · \d{4} · \d+:\d{2}$/);
    // Preview URLs can expire, so only check that the player is set up.
    await expect(firstSong.locator('audio')).toHaveAttribute('src', /^https:\/\//);
  });

  test('should display music videos with previews', async () => {
    await expect(sharedPage.locator('h4', { hasText: 'Music Videos' })).toBeVisible();
    const videos = sharedPage.locator('video');
    expect(await videos.count()).toBeGreaterThan(0);
    expect(await videos.count()).toBeLessThanOrEqual(4);
    await expect(videos.first()).toHaveAttribute('src', /^https:\/\//);
    await expect(videos.first()).toHaveAttribute('poster', /^https:\/\/.*640x360bb/);
  });
});
