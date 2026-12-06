const { test, expect } = require('@playwright/test');

test.describe('TVmaze API Integration', () => {
  test.describe.configure({ mode: 'serial' });
  let sharedPage;

  test.beforeAll(async ({ browser }) => {
    sharedPage = await browser.newPage();
    await sharedPage.goto('/api/tvmaze');
    await sharedPage.waitForLoadState('networkidle');
  });

  test.afterAll(async () => {
    if (sharedPage) await sharedPage.close();
  });

  test('should render basic page content and attribution', async () => {
    await expect(sharedPage).toHaveTitle(/TVmaze API/);
    await expect(sharedPage.locator('h2')).toContainText('TVmaze API');
    await expect(sharedPage.locator('a[href="https://www.tvmaze.com/api"]')).toHaveAttribute('target', '_blank');
    await expect(sharedPage.locator('a[href="https://www.tvmaze.com/"]')).toBeVisible();
    await expect(sharedPage.locator('a[href="https://creativecommons.org/licenses/by-sa/4.0/"]')).toBeVisible();
  });

  test('should display show details', async () => {
    const showLink = sharedPage.locator('h3 a');
    await expect(showLink).toContainText('Breaking Bad');
    await expect(showLink).toHaveAttribute('href', /^https:\/\/www\.tvmaze\.com\/shows\/169\//);
    await expect(sharedPage.locator('img[alt="Poster of Breaking Bad"]')).toHaveAttribute('src', /^https:\/\/static\.tvmaze\.com\//);
    await expect(sharedPage.locator('li', { hasText: 'Genres:' })).toContainText('Drama');
    await expect(sharedPage.locator('li', { hasText: 'Network:' })).toContainText('AMC');
  });

  test('should display cast and seasons', async () => {
    await expect(sharedPage.locator('h4', { hasText: 'Cast' })).toBeVisible();
    const castPhotos = sharedPage.locator('img[alt^="Photo of "]');
    expect(await castPhotos.count()).toBeGreaterThan(0);
    expect(await castPhotos.count()).toBeLessThanOrEqual(6);
    await expect(sharedPage.locator('a[href^="https://www.tvmaze.com/people/"]').first()).toBeVisible();

    await expect(sharedPage.locator('h4', { hasText: 'Seasons' })).toBeVisible();
    const seasonRows = sharedPage.locator('table tbody tr');
    expect(await seasonRows.count()).toBeGreaterThan(0);
    await expect(seasonRows.first().locator('a')).toHaveAttribute('href', /^https:\/\/www\.tvmaze\.com\/seasons\//);
  });

  test('should display popular shows airing today', async () => {
    await expect(sharedPage.locator('h4', { hasText: 'Popular Shows Airing Today' })).toBeVisible();
    const posters = sharedPage.locator('h4:has-text("Popular Shows Airing Today") + .row img');
    expect(await posters.count()).toBeGreaterThan(0);
    expect(await posters.count()).toBeLessThanOrEqual(12);
    await expect(posters.first()).toHaveAttribute('src', /^https:\/\/static\.tvmaze\.com\//);
    // Episode code and name, e.g. "S3E7: Pilot"
    await expect(sharedPage.locator('h4:has-text("Popular Shows Airing Today") + .row .col').first()).toContainText(/(S\d+E\d+|Special): /);
  });
});
