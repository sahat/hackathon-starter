const { test, expect } = require('@playwright/test');

test.describe('Open Library API Integration', () => {
  test.describe.configure({ mode: 'serial' });
  let sharedPage;

  test.beforeAll(async ({ browser }) => {
    sharedPage = await browser.newPage();
    await sharedPage.goto('/api/openlibrary');
    await sharedPage.waitForLoadState('networkidle');
  });

  test.afterAll(async () => {
    if (sharedPage) await sharedPage.close();
  });

  test('should render basic page content', async () => {
    await expect(sharedPage).toHaveTitle(/Open Library API/);
    await expect(sharedPage.locator('h2')).toContainText('Open Library API');

    const booksTable = sharedPage.locator('table.table');
    await expect(booksTable).toBeVisible();

    const tableHeaders = booksTable.locator('thead th');
    await expect(tableHeaders).toHaveCount(6);
    await expect(tableHeaders.nth(0)).toContainText('#');
    await expect(tableHeaders.nth(1)).toContainText('Cover');
    await expect(tableHeaders.nth(2)).toContainText('Title');
    await expect(tableHeaders.nth(3)).toContainText('Author');
    await expect(tableHeaders.nth(4)).toContainText('First Published');
    await expect(tableHeaders.nth(5)).toContainText('Editions');

    expect(await booksTable.locator('tbody tr').count()).toBeGreaterThan(0);
  });

  test('should display the details for the first book', async () => {
    const firstRowCells = sharedPage.locator('table.table tbody tr').nth(0).locator('td');

    await expect(firstRowCells.nth(0)).toHaveText('1');
    const titleLink = firstRowCells.nth(2).locator('a');
    expect((await titleLink.textContent()).trim().length).toBeGreaterThan(0);
    await expect(titleLink).toHaveAttribute('href', /^https:\/\/openlibrary\.org\/works\//);
    await expect(firstRowCells.nth(3)).toContainText(/\w+/);
    await expect(firstRowCells.nth(4)).toContainText(/^\d{3,4}$/);
    await expect(firstRowCells.nth(5)).toContainText(/^\d+$/);
  });
});
