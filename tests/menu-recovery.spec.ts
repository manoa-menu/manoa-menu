import { test, expect, type Page } from '@playwright/test';

const ccMenu = (dish: string) => [{ name: 'Monday', plateLunch: [dish], grabAndGo: [], specialMessage: '' }];

test.beforeEach(async ({ page }) => {
  await page.route('**/api/auth/session', route => route.fulfill({ json: {} }));
  await page.route('**/api/*-hours', route => route.fulfill({ json: { hours: null } }));
});

test('recovers from an outage through the visible retry button', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  let recover = false;
  await page.route('**/api/cc-menu?*', route => route.fulfill(recover
    ? { json: ccMenu('Recovered chicken') } : { status: 503, json: { error: 'temporary outage' } }));
  await page.goto('http://127.0.0.1:3000');
  await expect(page.locator('.MuiAlert-root')).toContainText('We couldn’t load this menu');
  await expect(page.getByRole('tab', { name: 'Gateway', exact: true })).toBeVisible();
  recover = true;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('Recovered chicken', { exact: true }).filter({ visible: true })).toBeVisible();
  await expect(page.locator('.MuiAlert-root')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('an old language response cannot overwrite the latest selection', async ({ page }) => {
  let releaseJapanese!: () => void;
  const japaneseGate = new Promise<void>(resolve => { releaseJapanese = resolve; });
  let japaneseStarted!: () => void;
  const started = new Promise<void>(resolve => { japaneseStarted = resolve; });
  await page.route('**/api/cc-menu?*', async route => {
    const language = new URL(route.request().url()).searchParams.get('language');
    if (language === 'Japanese') {
      japaneseStarted();
      await japaneseGate;
      await route.fulfill({ json: ccMenu('Old Japanese response') }).catch(() => {});
    } else {
      await route.fulfill({ json: ccMenu(language === 'Korean' ? 'Latest Korean response' : 'English chicken') });
    }
  });
  await page.goto('http://127.0.0.1:3000');
  await expect(page.getByText('English chicken', { exact: true }).filter({ visible: true })).toBeVisible();
  await page.getByRole('tab', { name: '日本語', exact: true }).click();
  await started;
  await page.getByRole('tab', { name: '한국어', exact: true }).click();
  await expect(page.getByText('Latest Korean response', { exact: true }).filter({ visible: true })).toBeVisible();
  releaseJapanese();
  await expect(page.getByText('Old Japanese response', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: '한국어', exact: true })).toHaveAttribute('aria-selected', 'true');
});

test('shows a partial-week notice and keeps the usable menu on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/cc-menu?*', route => route.fulfill({ json: ccMenu('Chicken') }));
  await page.route('**/api/sdx-menu?*', route => route.fulfill({ json: [
    { date: '2026-09-07', meals: [], status: 'unavailable' },
    { date: '2026-09-08', meals: [{ name: 'Lunch', groups: [
      { name: 'Grill', items: [{ formalName: 'Available tofu', isVegan: true }] },
    ] }] },
  ] }));
  await page.goto('http://127.0.0.1:3000');
  await page.getByRole('tab', { name: 'Gateway', exact: true }).click();
  await expect(page.locator('.MuiAlert-root')).toContainText('Some days couldn’t be loaded');
  await expect(page.getByText('Available tofu', { exact: true }).filter({ visible: true })).toBeVisible();
  await page.screenshot({ path: 'test-results/menu-recovery-mobile.png', fullPage: true, animations: 'disabled' });
});

const everyDay = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const winterBreak = {
  dateRangeLabel: 'Winter Break',
  from: '2020-01-01',
  to: '2035-01-01',
  blocks: [{
    daysLabel: 'Sunday - Saturday',
    days: everyDay,
    hours: [{ label: 'Winter Break', timeRange: null, closed: true }],
  }],
};

const lunch = [{
  name: 'Lunch',
  groups: [{ name: 'Grill', items: [{ formalName: 'Weekday tofu', isVegan: true }] }],
}];

test('shows Closed today for a closed-all-day, and Menu Unavailable after hours', async ({ page }) => {
  let releaseMenu!: () => void;
  const menuGate = new Promise<void>((resolve) => { releaseMenu = resolve; });
  await page.route('**/api/cc-hours', (route) => route.fulfill({
    json: { hours: 'Closed', closedAllDay: true, specialHours: winterBreak },
  }));
  await page.route('**/api/cc-menu?*', async (route) => {
    await menuGate;
    await route.fulfill({ json: [] }).catch(() => {});
  });
  await page.goto('http://127.0.0.1:3000');
  await expect(page.getByText('Closed today', { exact: true })).toBeVisible();
  await expect(page.locator('.MuiTypography-body2').filter({ hasText: /^Winter Break$/ })).toBeVisible();
  await expect(page.getByText('Menu Unavailable', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Loading...')).toHaveCount(0);
  releaseMenu();

  await page.route('**/api/cc-hours', (route) => route.fulfill({
    json: { hours: 'Closed', closedAllDay: false, specialHours: null },
  }));
  await page.route('**/api/cc-menu?*', (route) => route.fulfill({ json: [] }));
  await page.reload();
  await expect(page.getByText('Menu Unavailable', { exact: true })).toBeVisible();
  await expect(page.getByText('Closed today', { exact: true })).toHaveCount(0);
});

test('ignores empty weekends and banners a real Hale Aloha weekend failure', async ({ page }) => {
  await page.route('**/api/sdx-menu?*', (route) => route.fulfill({
    json: [
      { date: '2026-12-11', meals: lunch },
      { date: '2026-12-12', meals: [] },
      { date: '2026-12-13', meals: [] },
    ],
  }));
  await page.goto('http://127.0.0.1:3000');
  await page.getByRole('tab', { name: 'Gateway', exact: true }).click();
  await expect(page.getByText('Weekday tofu', { exact: true }).filter({ visible: true })).toBeVisible();
  await expect(page.getByText('Some days couldn’t be loaded')).toHaveCount(0);

  await page.route('**/api/sdx-menu?*', (route) => route.fulfill({
    json: [
      { date: '2026-12-11', meals: lunch },
      { date: '2026-12-12', meals: [], status: 'unavailable' },
      { date: '2026-12-13', meals: lunch },
    ],
  }));
  await page.getByRole('tab', { name: 'Hale Aloha', exact: true }).click();
  await expect(page.getByText('Some days couldn’t be loaded')).toBeVisible();
  await expect(page.getByText('Weekday tofu', { exact: true }).filter({ visible: true })).toBeVisible();
});

async function expectTextStaysAbsent(page: Page, text: string) {
  const started = Date.now();
  await expect.poll(async () => {
    const count = await page.getByText(text, { exact: true }).count();
    if (count > 0) return 'shown';
    if (Date.now() - started < 400) return 'waiting';
    return 'hidden';
  }).toBe('hidden');
}

test('omits the leading colon on unlabeled special-hours lines', async ({ page }) => {
  await page.route('**/api/cc-hours', route => route.fulfill({
    json: {
      hours: 'Closed',
      closedAllDay: true,
      specialHours: {
        dateRangeLabel: '12/11/2026 - 12/19/2026',
        from: '2020-01-01',
        to: '2035-01-01',
        blocks: [{
          daysLabel: 'Monday - Friday',
          days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
          hours: [
            { label: '', timeRange: '07:00 AM - 10:00 AM', closed: false },
            { label: 'Breakfast', timeRange: '07:30 AM - 10:00 AM', closed: false },
            { label: 'Thanksgiving : Brunch', timeRange: '10:30 AM - 01:30 PM', closed: false },
          ],
        }],
      },
    },
  }));
  await page.route('**/api/cc-menu?*', route => route.fulfill({ json: [] }));
  await page.goto('http://127.0.0.1:3000');
  await expect(page.getByText('07:00 AM - 10:00 AM', { exact: true })).toBeVisible();
  await expect(page.getByText(': 07:00 AM - 10:00 AM', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Breakfast: 07:30 AM - 10:00 AM', { exact: true })).toBeVisible();
  await expect(page.getByText('Thanksgiving : Brunch: 10:30 AM - 01:30 PM', { exact: true })).toBeVisible();

  await page.getByRole('tab', { name: '日本語', exact: true }).click();
  await expect(page.getByText('特別営業時間', { exact: true })).toBeVisible();
  await expect(page.getByText('07:00 AM - 10:00 AM', { exact: true })).toBeVisible();
  await expect(page.getByText(': 07:00 AM - 10:00 AM', { exact: true })).toHaveCount(0);
  await expect(page.getByText('朝食: 07:30 AM - 10:00 AM', { exact: true })).toBeVisible();
  await expect(page.getByText('Thanksgiving : ブランチ: 10:30 AM - 01:30 PM', { exact: true })).toBeVisible();
});

test('keeps Campus Center closed when the language changes', async ({ page }) => {
  const dishFor = (language: string | null) => ({
    English: 'Beef Stroganoff',
    Japanese: 'ビーフストロガノフ',
    Korean: '비프 스트로가노프',
    Chinese: '牛肉丝',
  }[language || 'English'] || 'Beef Stroganoff');

  await page.route('**/api/cc-hours', route => route.fulfill({
    json: {
      hours: 'Closed',
      closedAllDay: true,
      specialHours: {
        dateRangeLabel: '12/11/2026 - 12/18/2026',
        from: '2020-01-01',
        to: '2035-01-01',
        blocks: [{
          daysLabel: 'Sunday - Saturday',
          days: everyDay,
          hours: [{ label: 'Closed', timeRange: null, closed: true }],
        }],
      },
    },
  }));
  await page.route('**/api/cc-menu?*', route => {
    const language = new URL(route.request().url()).searchParams.get('language');
    return route.fulfill({ json: ccMenu(dishFor(language)) });
  });

  const englishMenu = page.waitForResponse(response => (
    response.url().includes('/api/cc-menu') && response.url().includes('language=English')
  ));
  await page.goto('http://127.0.0.1:3000');
  await englishMenu;
  await expect(page.getByText('Closed today', { exact: true })).toBeVisible();
  await expect(page.getByText('No menu today', { exact: true })).toBeVisible();
  await expect(page.locator('.MuiTypography-body2').filter({ hasText: /^Closed$/ })).toBeVisible();
  await expectTextStaysAbsent(page, 'Beef Stroganoff');

  const japaneseMenu = page.waitForResponse(response => (
    response.url().includes('/api/cc-menu') && response.url().includes('language=Japanese')
  ));
  await page.getByRole('tab', { name: '日本語', exact: true }).click();
  await japaneseMenu;
  await expect(page.getByRole('heading', { name: 'キャンパスセンターのメニュー' })).toBeVisible();
  await expect(page.getByText('本日休業', { exact: true })).toBeVisible();
  await expect(page.getByText('本日のメニューはありません', { exact: true })).toBeVisible();
  await expect(page.getByText('営業終了', { exact: true }).filter({ visible: true })).toBeVisible();
  await expect(page.locator('.MuiTypography-body2').filter({ hasText: /^休業$/ })).toBeVisible();
  await expect(page.locator('.MuiTypography-body2').filter({ hasText: /^Closed$/ })).toHaveCount(0);
  await expect(page.getByText('Closed', { exact: true })).toHaveCount(0);
  await expect(page.getByText(/Monday \(/)).toHaveCount(0);
  await expect(page.getByText('メイン', { exact: true })).toHaveCount(0);
  await expectTextStaysAbsent(page, 'Beef Stroganoff');
  await expectTextStaysAbsent(page, 'ビーフストロガノフ');

  const koreanMenu = page.waitForResponse(response => (
    response.url().includes('/api/cc-menu') && response.url().includes('language=Korean')
  ));
  await page.getByRole('tab', { name: '한국어', exact: true }).click();
  await koreanMenu;
  await expect(page.getByRole('heading', { name: '캠퍼스 센터 푸드 코트 메뉴' })).toBeVisible();
  await expect(page.getByText('오늘 휴무', { exact: true })).toBeVisible();
  await expect(page.getByText('영업 종료', { exact: true }).filter({ visible: true })).toBeVisible();
  await expect(page.locator('.MuiTypography-body2').filter({ hasText: /^휴무$/ })).toBeVisible();
  await expectTextStaysAbsent(page, 'Beef Stroganoff');
  await expectTextStaysAbsent(page, '비프 스트로가노프');

  const chineseMenu = page.waitForResponse(response => (
    response.url().includes('/api/cc-menu') && response.url().includes('language=Chinese')
  ));
  await page.getByRole('tab', { name: '中文', exact: true }).click();
  await chineseMenu;
  await expect(page.getByRole('heading', { name: '校园中心美食广场 菜单' })).toBeVisible();
  await expect(page.getByText('今日休息', { exact: true })).toBeVisible();
  await expect(page.getByText('已打烊', { exact: true }).filter({ visible: true })).toBeVisible();
  await expect(page.locator('.MuiTypography-body2').filter({ hasText: /^休息$/ })).toBeVisible();
  await expect(page.getByText(/Monday \(/)).toHaveCount(0);
  await expectTextStaysAbsent(page, 'Beef Stroganoff');
  await expectTextStaysAbsent(page, '牛肉丝');
});

test('shows the translated Campus Center menu instead of the previous language', async ({ page }) => {
  const waiting = new Map<string, Promise<void>>();
  const releaseLanguage = new Map<string, () => void>();
  const dishFor = (language: string) => ({
    English: 'Beef Stroganoff',
    Japanese: 'ビーフストロガノフ',
    Korean: '비프 스트로가노프',
    Chinese: '牛肉丝',
  }[language] || 'Beef Stroganoff');

  await page.route('**/api/cc-hours', route => route.fulfill({
    json: { hours: 'Open', closedAllDay: false, specialHours: null },
  }));
  await page.route('**/api/cc-menu?*', async route => {
    const language = new URL(route.request().url()).searchParams.get('language') || 'English';
    if (language !== 'English') {
      let gate = waiting.get(language);
      if (!gate) {
        gate = new Promise<void>((resolve) => { releaseLanguage.set(language, resolve); });
        waiting.set(language, gate);
      }
      await gate;
    }
    await route.fulfill({ json: ccMenu(dishFor(language)) }).catch(() => {});
  });

  const release = async (language: string) => {
    await expect.poll(() => releaseLanguage.has(language)).toBe(true);
    releaseLanguage.get(language)!();
  };

  await page.goto('http://127.0.0.1:3000');
  await expect(page.getByText('Beef Stroganoff', { exact: true }).filter({ visible: true })).toBeVisible();
  await expect(page.getByText(/Monday \(/).filter({ visible: true }).first()).toBeVisible();

  await page.getByRole('tab', { name: '日本語', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'キャンパスセンターのメニュー' })).toBeVisible();
  await expect(page.getByText('Beef Stroganoff', { exact: true })).toHaveCount(0);
  await expect(page.getByText(/Monday \(/)).toHaveCount(0);
  await expect(page.getByText('メイン', { exact: true })).toHaveCount(0);
  await expect(page.getByText('ビーフストロガノフ', { exact: true })).toHaveCount(0);
  await release('Japanese');
  await expect(page.getByText('ビーフストロガノフ', { exact: true }).filter({ visible: true })).toBeVisible();
  await expect(page.getByText(/月曜日/).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText('メイン', { exact: true }).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText('Beef Stroganoff', { exact: true })).toHaveCount(0);
  await expect(page.getByText(/Monday \(/)).toHaveCount(0);

  await page.getByRole('tab', { name: '한국어', exact: true }).click();
  await expect(page.getByText('ビーフストロガノフ', { exact: true })).toHaveCount(0);
  await expect(page.getByText(/月曜日/)).toHaveCount(0);
  await expect(page.getByText('비프 스트로가노프', { exact: true })).toHaveCount(0);
  await release('Korean');
  await expect(page.getByText('비프 스트로가노프', { exact: true }).filter({ visible: true })).toBeVisible();
  await expect(page.getByText(/월요일/).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText('주요리', { exact: true }).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText('Beef Stroganoff', { exact: true })).toHaveCount(0);

  await page.getByRole('tab', { name: '中文', exact: true }).click();
  await expect(page.getByText('비프 스트로가노프', { exact: true })).toHaveCount(0);
  await expect(page.getByText('牛肉丝', { exact: true })).toHaveCount(0);
  await release('Chinese');
  await expect(page.getByText('牛肉丝', { exact: true }).filter({ visible: true })).toBeVisible();
  await expect(page.getByText(/星期一/).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText('套餐', { exact: true }).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText('Beef Stroganoff', { exact: true })).toHaveCount(0);
  await expect(page.getByText(/Monday \(/)).toHaveCount(0);
});

test('explains the English fallback when translations are unavailable', async ({ page }) => {
  await page.route('**/api/cc-menu?*', route => route.fulfill({
    json: ccMenu('English fallback chicken'), headers: { 'X-Menu-Language': 'English' },
  }));
  await page.goto('http://127.0.0.1:3000');
  await expect(page.locator('.MuiAlert-root')).toContainText('Some translations are unavailable');
  await expect(page.getByText('English fallback chicken', { exact: true }).filter({ visible: true })).toBeVisible();
});
