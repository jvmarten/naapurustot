import { test, expect, type Page } from '@playwright/test';

/** The daily quiz: frozen questions, progress that survives a reload, answers sent once. */
const DAY = '2026-12-23';

async function setUp(page: Page, posts: unknown[]) {
  await page.clock.install({ time: new Date(`${DAY}T10:00:00Z`) });
  await page.route('**/quiz/daily**', async (route) => {
    const req = route.request();
    if (req.method() === 'POST') posts.push(req.postDataJSON());
    // Twelve players, everyone picking the first option (or, on a slider, that value).
    await route.fulfill({
      json: { n: 12, below: 6, answers: Array.from({ length: 9 }, () => [[0, 9], [1, 3]]) },
      headers: { 'access-control-allow-origin': '*' },
    });
  });
}

const next = (page: Page) => page.getByRole('button', { name: /^(Next question|See your result)/ });

async function answerOne(page: Page) {
  const lock = page.getByRole('button', { name: 'Lock in your answer' });
  const option = page.locator('section[aria-labelledby="quiz-q"] div.grid > button').first();
  await expect(lock.or(option)).toBeVisible();
  if (await lock.isVisible()) await lock.click();
  else await option.click();
  await next(page).waitFor();
}

test('a reload goes on with the daily quiz, and the results show how others answered', async ({ page }) => {
  const posts: { day: string; points: number; answers: unknown[] }[] = [];
  await setUp(page, posts);
  await page.goto(`/en/quiz/?pv=${DAY}&p=700`);
  await expect(page.getByText('Your friend got 700 points. Can you beat that?')).toBeVisible();
  await page.getByRole('button', { name: 'Play the same game' }).click();

  for (let i = 0; i < 3; i++) {
    await answerOne(page);
    if (i < 2) await next(page).click();
  }
  await page.reload();
  await page.getByRole('button', { name: 'Continue the daily quiz (question 4/9)' }).click();
  await expect(page.getByText('Question 4/9')).toBeVisible();

  for (let i = 3; i < 9; i++) {
    await answerOne(page);
    await next(page).click();
  }
  await expect(page.getByRole('heading', { name: 'Daily quiz 23/12/2026' })).toBeVisible();
  await expect(page.getByText(/75% got this right|0% got this right|25% got this right/).first()).toBeVisible();
  expect(posts).toHaveLength(1);
  expect(posts[0].day).toBe(DAY);
  expect(posts[0].answers).toHaveLength(9);

  // The start page now offers the finished quiz's answers, not another try.
  await page.goto('/en/quiz/');
  await expect(page.getByRole('button', { name: /^(Play|Continue) the daily quiz/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'See the answers' }).click();
  await expect(page.getByRole('heading', { name: 'Daily quiz 23/12/2026' })).toBeVisible();
  expect(posts).toHaveLength(1);
});
