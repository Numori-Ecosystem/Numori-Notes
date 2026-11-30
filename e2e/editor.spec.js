// End-to-end tests for the note editor: typing, results, the marking of
// numbers taken from text, sum highlighting, copying, and the security policy.
import { test, expect } from '@playwright/test'

// Each test gets a fresh browser profile, so the app starts as on first use
const openNewNote = async (page) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Skip' }).click()
  await page.getByRole('button', { name: 'Create new note' }).click()
  const editor = page.locator('.cm-content')
  await editor.click()
  return editor
}

const results = (page) => page.locator('.numori-inline-result')

// Put the cursor at the end of a line (1-based)
const goToLine = async (page, line) => {
  await page
    .locator('.cm-line')
    .nth(line - 1)
    .click()
  await page.keyboard.press('End')
}

test('shows results as you type', async ({ page }) => {
  await openNewNote(page)
  await page.keyboard.type('2 + 3\n5 km in m\n10% of 250')
  await expect(results(page)).toHaveText(['= 5', '= 5,000 m', '= 25'])
})

test('a number written on its own shows no result', async ({ page }) => {
  await openNewNote(page)
  await page.keyboard.type('42\n42 + 1')
  await expect(results(page)).toHaveText(['= 43'])
})

test('results follow edits to earlier lines', async ({ page }) => {
  await openNewNote(page)
  await page.keyboard.type('x = 10\nx * 2')
  await expect(results(page)).toHaveText(['= 20'])
  await goToLine(page, 1)
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Backspace')
  await page.keyboard.type('21')
  await expect(results(page)).toHaveText(['= 42'])
})

test('numbers taken from text are marked and explained', async ({ page }) => {
  await openNewNote(page)
  await page.keyboard.type('Rent 900 eur\n1 + 1')
  const fromText = page.locator('.numori-inline-result-text')
  await expect(fromText).toHaveText('= 900 EUR')
  await expect(fromText).toHaveAttribute('title', /quotes/)
  // A calculated result isn't marked
  await expect(page.locator('.numori-inline-result:not(.numori-inline-result-text)')).toHaveText(
    '= 2',
  )
})

test('quoting a number leaves it out of the sum', async ({ page }) => {
  await openNewNote(page)
  await page.keyboard.type('Room "101"\nNight 1: $120\nNight 2: $120\nsum')
  await expect(results(page).last()).toHaveText('= 240 USD')
})

test('the cursor on a sum highlights the lines it added up', async ({ page }) => {
  await openNewNote(page)
  await page.keyboard.type('Ignored 5\n\n10\n20\nsum')
  const sources = page.locator('.numori-sum-source')
  await expect(sources).toHaveCount(2)
  await expect(sources).toHaveText(['10', '20'])

  await goToLine(page, 3)
  await expect(sources).toHaveCount(0)
})

test('clicking a result copies it', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await openNewNote(page)
  await page.keyboard.type('6 * 7')
  await results(page).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('42')
})

test('the security policy reports no violations', async ({ page }) => {
  const reports = []
  page.on('console', (message) => {
    if (/Content Security Policy/i.test(message.text())) reports.push(message.text())
  })
  await openNewNote(page)
  await page.keyboard.type('price = $120\ntax = 8% of price\ntotal = price + tax\nsqrt(16)')
  await expect(results(page).last()).toHaveText('= 4')
  expect(reports).toEqual([])
})
