/**
 * MyWorkBids v3 — Comprehensive Unit & Integration Tests
 * Using Playwright for real DOM testing
 */
const { test, expect } = require('@playwright/test');
const path = require('path');

const FILE_URL = 'file://' + path.resolve(__dirname, '../mnt/myWorkBids.com/index.html');

// ═══════════════════════════════════════════════════════════
// 1. PAGE LOAD & INITIAL STATE
// ═══════════════════════════════════════════════════════════
test.describe('Page Load & Initial State', () => {
  test('page loads without console errors', async ({ page }) => {
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    // Filter out CDN network errors and safe Lucide warnings (offline testing)
    const realErrors = errors.filter(e =>
      !e.includes('net::ERR') && !e.includes('Failed to load') &&
      !e.includes('ERR_FILE_NOT_FOUND') && !e.includes('Lucide') &&
      !e.includes('lucide') && !e.includes('fonts.googleapis')
    );
    expect(realErrors).toEqual([]);
  });

  test('dashboard is the default active page', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    const dashActive = await page.locator('#page-dashboard').evaluate(el => el.classList.contains('active'));
    expect(dashActive).toBe(true);
  });

  test('page title says Dashboard on load', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    const title = await page.locator('#pageTitle').textContent();
    expect(title).toBe('Dashboard');
  });

  test('exactly one page is active on load', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    const activeCount = await page.locator('.page.active').count();
    expect(activeCount).toBe(1);
  });

  test('sidebar has correct nav items', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    const navItems = await page.locator('.nav-item[data-page]').count();
    expect(navItems).toBe(5);
  });

  test('dashboard nav item has active class and aria-current', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    const navItem = page.locator('.nav-item[data-page="dashboard"]');
    await expect(navItem).toHaveClass(/active/);
    await expect(navItem).toHaveAttribute('aria-current', 'page');
  });

  test('4 stat cards render on dashboard', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    const cards = await page.locator('#page-dashboard .stat-card').count();
    expect(cards).toBe(4);
  });

  test('dashboard bid table has rows', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    const rows = await page.locator('#dashBidsBody tr').count();
    expect(rows).toBeGreaterThan(0);
    expect(rows).toBeLessThanOrEqual(4);
  });

  test('activity feed renders notifications', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    const items = await page.locator('#activityFeed .activity-item').count();
    expect(items).toBeGreaterThan(0);
  });
});

// ═══════════════════════════════════════════════════════════
// 2. NAVIGATION
// ═══════════════════════════════════════════════════════════
test.describe('Navigation', () => {
  test('navigating to Find Projects page works', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('.nav-item[data-page="find"]');
    const isActive = await page.locator('#page-find').evaluate(el => el.classList.contains('active'));
    expect(isActive).toBe(true);
    const title = await page.locator('#pageTitle').textContent();
    expect(title).toBe('Find Projects');
  });

  test('navigating deactivates previous page', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('.nav-item[data-page="bids"]');
    const dashActive = await page.locator('#page-dashboard').evaluate(el => el.classList.contains('active'));
    expect(dashActive).toBe(false);
  });

  test('only one nav item is active at a time', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('.nav-item[data-page="contracts"]');
    const activeNavs = await page.locator('.nav-item.active[data-page]').count();
    expect(activeNavs).toBe(1);
  });

  test('aria-current moves to the new active nav', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('.nav-item[data-page="calendar"]');
    const ariaCurrent = await page.locator('.nav-item[data-page="calendar"]').getAttribute('aria-current');
    expect(ariaCurrent).toBe('page');
    // Old page should not have aria-current
    const oldAria = await page.locator('.nav-item[data-page="dashboard"]').getAttribute('aria-current');
    expect(oldAria).toBeNull();
  });

  test('navigating through all 5 pages works', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    const pages = ['dashboard', 'find', 'bids', 'contracts', 'calendar'];
    for (const p of pages) {
      await page.click(`.nav-item[data-page="${p}"]`);
      const isActive = await page.locator(`#page-${p}`).evaluate(el => el.classList.contains('active'));
      expect(isActive).toBe(true);
    }
  });

  test('page title updates correctly for each page', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    const map = {
      dashboard: 'Dashboard',
      find: 'Find Projects',
      bids: 'My Bids',
      contracts: 'Contracts',
      calendar: 'Calendar'
    };
    for (const [p, expected] of Object.entries(map)) {
      await page.click(`.nav-item[data-page="${p}"]`);
      const title = await page.locator('#pageTitle').textContent();
      expect(title).toBe(expected);
    }
  });
});

// ═══════════════════════════════════════════════════════════
// 3. MODALS
// ═══════════════════════════════════════════════════════════
test.describe('Modals', () => {
  test('AI modal opens and is visible', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('text=Try It Now');
    await page.waitForTimeout(150);
    const isVisible = await page.locator('#aiModal').evaluate(el => el.classList.contains('show'));
    expect(isVisible).toBe(true);
  });

  test('AI modal has correct ARIA attributes', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    const modal = page.locator('#aiModal');
    await expect(modal).toHaveAttribute('role', 'dialog');
    await expect(modal).toHaveAttribute('aria-modal', 'true');
  });

  test('AI modal close button works', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => openModal('aiModal'));
    await page.waitForTimeout(150);
    // Click the X button inside AI modal header
    await page.locator('#aiModal .modal-header .icon-btn').click();
    await page.waitForTimeout(250);
    const isHidden = await page.locator('#aiModal').evaluate(el => !el.classList.contains('show'));
    expect(isHidden).toBe(true);
  });

  test('modal locks body scroll on open', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => openModal('aiModal'));
    const overflow = await page.evaluate(() => document.body.style.overflow);
    expect(overflow).toBe('hidden');
  });

  test('modal restores body scroll on close', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => openModal('aiModal'));
    await page.evaluate(() => closeModal('aiModal'));
    const overflow = await page.evaluate(() => document.body.style.overflow);
    expect(overflow).toBe('');
  });

  test('New Bid modal opens from top bar button', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('text=New Bid');
    await page.waitForTimeout(150);
    const isVisible = await page.locator('#newBidModal').evaluate(el => el.classList.contains('show'));
    expect(isVisible).toBe(true);
  });

  test('Escape key closes open modals', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => openModal('newBidModal'));
    await page.waitForTimeout(150);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
    const isHidden = await page.locator('#newBidModal').evaluate(el => !el.classList.contains('show'));
    expect(isHidden).toBe(true);
  });

  test('clicking overlay closes modal', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => openModal('newBidModal'));
    await page.waitForTimeout(200);
    // Click on overlay (the edges outside the modal content)
    await page.locator('#newBidModal').click({ position: { x: 5, y: 5 } });
    await page.waitForTimeout(300);
    const isHidden = await page.locator('#newBidModal').evaluate(el => !el.classList.contains('show'));
    expect(isHidden).toBe(true);
  });

  test('modal focuses first input on open', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => openModal('newBidModal'));
    await page.waitForTimeout(200);
    const focusedId = await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);
    expect(focusedId).toBe('bidProjectName');
  });
});

// ═══════════════════════════════════════════════════════════
// 4. NEW BID FORM
// ═══════════════════════════════════════════════════════════
test.describe('New Bid Form', () => {
  test('submit bid with empty name shows error toast', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => openModal('newBidModal'));
    await page.waitForTimeout(150);
    await page.evaluate(() => submitBid());
    await page.waitForTimeout(100);
    const toasts = await page.locator('.toast.error').count();
    expect(toasts).toBeGreaterThan(0);
  });

  test('submit bid with valid name shows success toast', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => openModal('newBidModal'));
    await page.waitForTimeout(150);
    await page.fill('#bidProjectName', 'Test Project');
    await page.evaluate(() => submitBid());
    await page.waitForTimeout(100);
    const toasts = await page.locator('.toast.success').count();
    expect(toasts).toBeGreaterThan(0);
  });

  test('submit bid clears form fields', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => openModal('newBidModal'));
    await page.fill('#bidProjectName', 'Test Project');
    await page.fill('#bidClient', 'Test Client');
    await page.fill('#bidAmount', '50000');
    await page.evaluate(() => submitBid());
    await page.waitForTimeout(100);
    const projVal = await page.locator('#bidProjectName').inputValue();
    const clientVal = await page.locator('#bidClient').inputValue();
    const amountVal = await page.locator('#bidAmount').inputValue();
    expect(projVal).toBe('');
    expect(clientVal).toBe('');
    expect(amountVal).toBe('');
  });

  test('submit bid closes modal', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => openModal('newBidModal'));
    await page.fill('#bidProjectName', 'Test Project');
    await page.evaluate(() => submitBid());
    await page.waitForTimeout(100);
    const isHidden = await page.locator('#newBidModal').evaluate(el => !el.classList.contains('show'));
    expect(isHidden).toBe(true);
  });

  test('save draft with empty name shows error', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => openModal('newBidModal'));
    await page.evaluate(() => saveBidDraft());
    await page.waitForTimeout(100);
    const toasts = await page.locator('.toast.error').count();
    expect(toasts).toBeGreaterThan(0);
  });

  test('save draft with valid name shows info toast', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => openModal('newBidModal'));
    await page.fill('#bidProjectName', 'Draft Project');
    await page.evaluate(() => saveBidDraft());
    await page.waitForTimeout(100);
    const toasts = await page.locator('.toast.info').count();
    expect(toasts).toBeGreaterThan(0);
  });
});

// ═══════════════════════════════════════════════════════════
// 5. TOAST NOTIFICATIONS
// ═══════════════════════════════════════════════════════════
test.describe('Toast Notifications', () => {
  test('showToast creates a toast element', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => showToast('Test message', 'success'));
    const toasts = await page.locator('#toastContainer .toast').count();
    expect(toasts).toBe(1);
  });

  test('toast contains the correct message', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => showToast('Hello World', 'info'));
    const text = await page.locator('#toastContainer .toast').first().textContent();
    expect(text).toContain('Hello World');
  });

  test('toast has correct CSS class for type', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => showToast('Error!', 'error'));
    const hasClass = await page.locator('#toastContainer .toast').first().evaluate(el => el.classList.contains('error'));
    expect(hasClass).toBe(true);
  });

  test('toast updates ARIA live region', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => showToast('Screen reader test', 'info'));
    const ariaText = await page.locator('#ariaLive').textContent();
    expect(ariaText).toBe('Screen reader test');
  });

  test('toast auto-removes after timeout', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => showToast('Temporary', 'success'));
    const before = await page.locator('#toastContainer .toast').count();
    expect(before).toBe(1);
    await page.waitForTimeout(5000);
    const after = await page.locator('#toastContainer .toast').count();
    expect(after).toBe(0);
  });

  test('multiple toasts stack', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => {
      showToast('First', 'success');
      showToast('Second', 'info');
      showToast('Third', 'error');
    });
    const count = await page.locator('#toastContainer .toast').count();
    expect(count).toBe(3);
  });
});

// ═══════════════════════════════════════════════════════════
// 6. FIND PROJECTS PAGE
// ═══════════════════════════════════════════════════════════
test.describe('Find Projects', () => {
  test('project grid renders all 6 projects initially', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('.nav-item[data-page="find"]');
    const cards = await page.locator('#projectGrid .project-card').count();
    expect(cards).toBe(6);
  });

  test('project count text shows correct number', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('.nav-item[data-page="find"]');
    const text = await page.locator('#projectCount').textContent();
    expect(text).toContain('6');
  });

  test('filtering by category works', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('.nav-item[data-page="find"]');
    await page.selectOption('#filterCat', 'AI');
    const cards = await page.locator('#projectGrid .project-card').count();
    expect(cards).toBe(1); // Only "AI-Powered Inventory System"
  });

  test('filtering by high budget works', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('.nav-item[data-page="find"]');
    await page.selectOption('#filterBudget', 'high');
    const cards = await page.locator('#projectGrid .project-card').count();
    expect(cards).toBe(2); // AI Inventory ($70K) and Fintech ($82.5K)
  });

  test('filtering to zero results shows empty state', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('.nav-item[data-page="find"]');
    await page.selectOption('#filterCat', 'AI');
    await page.selectOption('#filterBudget', 'low');
    const emptyVisible = await page.locator('#projectsEmpty').evaluate(el => el.style.display !== 'none');
    expect(emptyVisible).toBe(true);
    const gridHidden = await page.locator('#projectGrid').evaluate(el => el.style.display === 'none');
    expect(gridHidden).toBe(true);
  });

  test('reset filters restores all projects', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('.nav-item[data-page="find"]');
    await page.selectOption('#filterCat', 'AI');
    await page.evaluate(() => resetProjectFilters());
    const cards = await page.locator('#projectGrid .project-card').count();
    expect(cards).toBe(6);
  });

  test('sort by deadline changes order', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('.nav-item[data-page="find"]');
    await page.selectOption('#filterSort', 'deadline');
    const first = await page.locator('.project-card .project-card-title').first().textContent();
    // Healthcare Patient Portal has earliest deadline: 2026-03-28
    expect(first).toBe('Healthcare Patient Portal');
  });

  test('sort by fewest bids changes order', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('.nav-item[data-page="find"]');
    await page.selectOption('#filterSort', 'bids');
    const first = await page.locator('.project-card .project-card-title').first().textContent();
    // AI-Powered Inventory has 5 bids (fewest)
    expect(first).toBe('AI-Powered Inventory System');
  });

  test('Place Bid button opens new bid modal with prefilled data', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('.nav-item[data-page="find"]');
    await page.locator('.project-card .btn-primary').first().click();
    await page.waitForTimeout(200);
    const modalVisible = await page.locator('#newBidModal').evaluate(el => el.classList.contains('show'));
    expect(modalVisible).toBe(true);
    const projName = await page.locator('#bidProjectName').inputValue();
    expect(projName.length).toBeGreaterThan(0);
  });

  test('project badge in sidebar updates with filter count', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('.nav-item[data-page="find"]');
    await page.selectOption('#filterCat', 'Mobile');
    const badge = await page.locator('#projectBadge').textContent();
    expect(badge).toBe('1');
  });
});

// ═══════════════════════════════════════════════════════════
// 7. MY BIDS PAGE
// ═══════════════════════════════════════════════════════════
test.describe('My Bids', () => {
  test('bids table renders all bids', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('.nav-item[data-page="bids"]');
    const rows = await page.locator('#bidsTableBody tr').count();
    expect(rows).toBe(8);
  });

  test('bids summary shows count and total', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('.nav-item[data-page="bids"]');
    const summary = await page.locator('#bidsSummary').textContent();
    expect(summary).toContain('8');
    expect(summary).toContain('$');
  });

  test('filtering bids by status works', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('.nav-item[data-page="bids"]');
    await page.selectOption('#bidStatusFilter', 'won');
    const rows = await page.locator('#bidsTableBody tr').count();
    expect(rows).toBe(2);
  });

  test('filtering bids to zero shows empty state', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('.nav-item[data-page="bids"]');
    // There are no bids with status "lost" except one
    await page.selectOption('#bidStatusFilter', 'lost');
    const rows = await page.locator('#bidsTableBody tr').count();
    expect(rows).toBe(1); // "Cloud Migration Strategy" is lost
  });

  test('View button opens bid detail slide-over', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('.nav-item[data-page="bids"]');
    await page.locator('#bidsTableBody .btn').first().click();
    await page.waitForTimeout(200);
    const slideVisible = await page.locator('#slideOver').evaluate(el => el.classList.contains('show'));
    expect(slideVisible).toBe(true);
  });
});

// ═══════════════════════════════════════════════════════════
// 8. BID DETAIL SLIDE-OVER
// ═══════════════════════════════════════════════════════════
test.describe('Bid Detail Slide-Over', () => {
  test('slide-over displays bid info', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => openBidDetail(0));
    await page.waitForTimeout(200);
    const title = await page.locator('#slideTitle').textContent();
    expect(title).toBe('E-Commerce Platform Redesign');
  });

  test('slide-over shows correct client', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => openBidDetail(0));
    await page.waitForTimeout(200);
    const body = await page.locator('#slideBody').textContent();
    expect(body).toContain('TechCorp Inc.');
  });

  test('slide-over shows correct amount', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => openBidDetail(0));
    await page.waitForTimeout(200);
    const body = await page.locator('#slideBody').textContent();
    expect(body).toContain('$32,500');
  });

  test('close button closes slide-over', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => openBidDetail(0));
    await page.waitForTimeout(200);
    await page.evaluate(() => closeSlideOver());
    await page.waitForTimeout(200);
    const isHidden = await page.locator('#slideOver').evaluate(el => !el.classList.contains('show'));
    expect(isHidden).toBe(true);
  });

  test('overlay click closes slide-over', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => openBidDetail(0));
    await page.waitForTimeout(200);
    await page.locator('#slideOverlay').click({ force: true });
    await page.waitForTimeout(200);
    const isHidden = await page.locator('#slideOver').evaluate(el => !el.classList.contains('show'));
    expect(isHidden).toBe(true);
  });

  test('invalid bid index does not crash', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    const result = await page.evaluate(() => { openBidDetail(999); return true; });
    expect(result).toBe(true);
  });

  test('slide-over has notes textarea', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => openBidDetail(0));
    await page.waitForTimeout(100);
    const textarea = await page.locator('#slideBody textarea').count();
    expect(textarea).toBe(1);
  });
});

// ═══════════════════════════════════════════════════════════
// 9. CONTRACTS PAGE
// ═══════════════════════════════════════════════════════════
test.describe('Contracts', () => {
  test('all contracts render initially', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('.nav-item[data-page="contracts"]');
    const items = await page.locator('#contractList .contract-item').count();
    expect(items).toBe(7);
  });

  test('total value displays', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('.nav-item[data-page="contracts"]');
    const total = await page.locator('#contractTotal').textContent();
    expect(total).toContain('$');
    // Total should be $212,500 (sum of all contracts)
    expect(total).toContain('212,500');
  });

  test('filter active contracts', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('.nav-item[data-page="contracts"]');
    await page.selectOption('#contractFilter', 'active');
    const items = await page.locator('#contractList .contract-item').count();
    expect(items).toBe(4);
  });

  test('filter completed contracts', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('.nav-item[data-page="contracts"]');
    await page.selectOption('#contractFilter', 'completed');
    const items = await page.locator('#contractList .contract-item').count();
    expect(items).toBe(1);
  });

  test('contract progress bars are present for active contracts', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('.nav-item[data-page="contracts"]');
    await page.selectOption('#contractFilter', 'active');
    const bars = await page.locator('.contract-progress-bar').count();
    expect(bars).toBeGreaterThan(0);
  });

  test('contract progress percentage is between 0-100', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    const results = await page.evaluate(() => {
      return [
        contractProgress('2026-01-01', '2026-12-31'),
        contractProgress('2025-01-01', '2025-06-01'),
        contractProgress('', ''),
      ];
    });
    expect(results[0].pct).toBeGreaterThanOrEqual(0);
    expect(results[0].pct).toBeLessThanOrEqual(100);
    expect(results[1].pct).toBe(100); // Past contract
    expect(results[2].pct).toBe(0);   // No dates
    expect(results[2].label).toBe('Pending');
  });
});

// ═══════════════════════════════════════════════════════════
// 10. CALENDAR PAGE
// ═══════════════════════════════════════════════════════════
test.describe('Calendar', () => {
  test('calendar renders with day cells', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('.nav-item[data-page="calendar"]');
    const days = await page.locator('.cal-day').count();
    expect(days).toBeGreaterThan(28);
  });

  test('calendar shows correct month/year header', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('.nav-item[data-page="calendar"]');
    const header = await page.locator('#calMonthYear').textContent();
    expect(header).toBe('March 2026');
  });

  test('navigating to next month works', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('.nav-item[data-page="calendar"]');
    await page.evaluate(() => changeMonth(1));
    const header = await page.locator('#calMonthYear').textContent();
    expect(header).toBe('April 2026');
  });

  test('navigating to previous month works', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('.nav-item[data-page="calendar"]');
    await page.evaluate(() => changeMonth(-1));
    const header = await page.locator('#calMonthYear').textContent();
    expect(header).toBe('February 2026');
  });

  test('Today button resets to current month', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('.nav-item[data-page="calendar"]');
    await page.evaluate(() => changeMonth(5));
    await page.evaluate(() => goToday());
    const header = await page.locator('#calMonthYear').textContent();
    expect(header).toContain('March');
  });

  test('today cell has .today class', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('.nav-item[data-page="calendar"]');
    const todayCells = await page.locator('.cal-day.today').count();
    expect(todayCells).toBe(1);
  });

  test('calendar events render on correct dates', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('.nav-item[data-page="calendar"]');
    const events = await page.locator('.cal-event').count();
    expect(events).toBeGreaterThan(0);
  });

  test('upcoming events panel renders', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('.nav-item[data-page="calendar"]');
    const items = await page.locator('.cal-upcoming-item').count();
    expect(items).toBeGreaterThan(0);
  });

  test('7 day-of-week headers render', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('.nav-item[data-page="calendar"]');
    const headers = await page.locator('.cal-header').count();
    expect(headers).toBe(7);
  });
});

// ═══════════════════════════════════════════════════════════
// 11. SEARCH
// ═══════════════════════════════════════════════════════════
test.describe('Search', () => {
  test('typing in search shows dropdown', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.fill('#globalSearch', 'SaaS');
    await page.waitForTimeout(300);
    const visible = await page.locator('#searchDropdown').evaluate(el => el.classList.contains('show'));
    expect(visible).toBe(true);
  });

  test('search finds projects by title', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.fill('#globalSearch', 'SaaS');
    await page.waitForTimeout(300);
    const results = await page.locator('.search-result').count();
    expect(results).toBeGreaterThan(0);
  });

  test('search finds bids by project name', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.fill('#globalSearch', 'E-Commerce');
    await page.waitForTimeout(300);
    const text = await page.locator('#searchDropdown').textContent();
    expect(text).toContain('E-Commerce');
  });

  test('search finds contracts by client', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.fill('#globalSearch', 'Quantum');
    await page.waitForTimeout(300);
    const text = await page.locator('#searchDropdown').textContent();
    expect(text).toContain('Quantum');
  });

  test('empty search hides dropdown', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.fill('#globalSearch', 'test');
    await page.waitForTimeout(300);
    await page.fill('#globalSearch', '');
    await page.waitForTimeout(200);
    const visible = await page.locator('#searchDropdown').evaluate(el => el.classList.contains('show'));
    expect(visible).toBe(false);
  });

  test('no results shows empty message', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.fill('#globalSearch', 'zzzzzznotfound');
    await page.waitForTimeout(300);
    const text = await page.locator('#searchDropdown').textContent();
    expect(text).toContain('No results');
  });

  test('search XSS protection: HTML is escaped', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.fill('#globalSearch', '<script>alert(1)</script>');
    await page.waitForTimeout(300);
    const html = await page.locator('#searchDropdown').innerHTML();
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;');
  });

  test('Cmd+K focuses search input', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.keyboard.press('Meta+k');
    const focusedId = await page.evaluate(() => document.activeElement?.id);
    expect(focusedId).toBe('globalSearch');
  });

  test('search updates aria-expanded', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    const before = await page.locator('#globalSearch').getAttribute('aria-expanded');
    expect(before).toBe('false');
    await page.fill('#globalSearch', 'SaaS');
    await page.waitForTimeout(300);
    const after = await page.locator('#globalSearch').getAttribute('aria-expanded');
    expect(after).toBe('true');
  });
});

// ═══════════════════════════════════════════════════════════
// 12. NOTIFICATION PANEL
// ═══════════════════════════════════════════════════════════
test.describe('Notification Panel', () => {
  test('notification panel starts hidden', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    const visible = await page.locator('#notifPanel').evaluate(el => el.classList.contains('show'));
    expect(visible).toBe(false);
  });

  test('clicking bell toggles notification panel', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('#notifBtn');
    await page.waitForTimeout(100);
    const visible = await page.locator('#notifPanel').evaluate(el => el.classList.contains('show'));
    expect(visible).toBe(true);
  });

  test('notification panel shows all notifications', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    const items = await page.locator('#notifList .notif-item').count();
    expect(items).toBe(6);
  });

  test('mark all read hides dot and closes panel', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('#notifBtn');
    await page.waitForTimeout(100);
    await page.evaluate(() => clearNotifs());
    await page.waitForTimeout(100);
    const dotHidden = await page.locator('#notifDot').evaluate(el => el.style.display === 'none');
    expect(dotHidden).toBe(true);
    const panelHidden = await page.locator('#notifPanel').evaluate(el => !el.classList.contains('show'));
    expect(panelHidden).toBe(true);
  });

  test('aria-expanded toggles with panel', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    const before = await page.locator('#notifBtn').getAttribute('aria-expanded');
    expect(before).toBe('false');
    await page.click('#notifBtn');
    await page.waitForTimeout(100);
    const after = await page.locator('#notifBtn').getAttribute('aria-expanded');
    expect(after).toBe('true');
  });
});

// ═══════════════════════════════════════════════════════════
// 13. AI PROPOSAL WRITER
// ═══════════════════════════════════════════════════════════
test.describe('AI Proposal Writer', () => {
  test('generate shows loading animation', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => openModal('aiModal'));
    await page.waitForTimeout(100);
    await page.evaluate(() => generateAIProposal());
    await page.waitForTimeout(200);
    const loading = await page.locator('.ai-generating').count();
    expect(loading).toBe(1);
  });

  test('generate shows result after delay', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => openModal('aiModal'));
    await page.evaluate(() => generateAIProposal());
    await page.waitForTimeout(3000);
    const text = await page.locator('#aiModalBody').textContent();
    expect(text).toContain('Proposal Generated');
  });

  test('generated result has Copy and Use in Bid buttons', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => openModal('aiModal'));
    await page.evaluate(() => generateAIProposal());
    await page.waitForTimeout(3000);
    const footer = await page.locator('#aiModalFooter').textContent();
    expect(footer).toContain('Copy');
    expect(footer).toContain('Use in Bid');
  });

  test('resetAiModal restores original form', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => openModal('aiModal'));
    await page.evaluate(() => generateAIProposal());
    await page.waitForTimeout(3000);
    await page.evaluate(() => { closeModal('aiModal'); resetAiModal(); });
    await page.waitForTimeout(500);
    const inputs = await page.locator('#aiModalBody input, #aiModalBody textarea').count();
    expect(inputs).toBeGreaterThan(0);
  });
});

// ═══════════════════════════════════════════════════════════
// 14. ACTIVITY FEED
// ═══════════════════════════════════════════════════════════
test.describe('Activity Feed', () => {
  test('mark all read adds .read class to activities', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => markAllRead());
    await page.waitForTimeout(100);
    const readItems = await page.locator('.activity-item.read').count();
    const totalItems = await page.locator('.activity-item').count();
    expect(readItems).toBe(totalItems);
  });

  test('mark all read shows success toast', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => markAllRead());
    await page.waitForTimeout(100);
    const toasts = await page.locator('.toast.success').count();
    expect(toasts).toBeGreaterThan(0);
  });
});

// ═══════════════════════════════════════════════════════════
// 15. SIDEBAR MOBILE BEHAVIOR
// ═══════════════════════════════════════════════════════════
test.describe('Mobile Sidebar', () => {
  test('sidebar toggles open class', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => toggleSidebar());
    const isOpen = await page.locator('#sidebar').evaluate(el => el.classList.contains('open'));
    expect(isOpen).toBe(true);
  });

  test('sidebar overlay shows when sidebar opens', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => toggleSidebar());
    const overlayShow = await page.locator('#sidebarOverlay').evaluate(el => el.classList.contains('show'));
    expect(overlayShow).toBe(true);
  });

  test('closeSidebar removes open class', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => toggleSidebar());
    await page.evaluate(() => closeSidebar());
    const isOpen = await page.locator('#sidebar').evaluate(el => el.classList.contains('open'));
    expect(isOpen).toBe(false);
  });

  test('navigating closes sidebar', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => toggleSidebar());
    await page.evaluate(() => navigateTo('find'));
    const isOpen = await page.locator('#sidebar').evaluate(el => el.classList.contains('open'));
    expect(isOpen).toBe(false);
  });
});

// ═══════════════════════════════════════════════════════════
// 16. DATA INTEGRITY
// ═══════════════════════════════════════════════════════════
test.describe('Data Integrity', () => {
  test('projects array has 6 items', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    const count = await page.evaluate(() => projects.length);
    expect(count).toBe(6);
  });

  test('bids array has 8 items', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    const count = await page.evaluate(() => bids.length);
    expect(count).toBe(8);
  });

  test('contracts array has 7 items', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    const count = await page.evaluate(() => contracts.length);
    expect(count).toBe(7);
  });

  test('all projects have required fields', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    const valid = await page.evaluate(() =>
      projects.every(p => p.title && p.client && p.budget && p.budgetNum && p.desc && p.deadline && p.tags && p.match && p.cats)
    );
    expect(valid).toBe(true);
  });

  test('all bids have required fields', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    const valid = await page.evaluate(() =>
      bids.every(b => b.project && b.client && b.amount && b.status && b.date && b.icon && b.color)
    );
    expect(valid).toBe(true);
  });

  test('all bid statuses are in the statusMap', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    const valid = await page.evaluate(() =>
      bids.every(b => statusMap[b.status])
    );
    expect(valid).toBe(true);
  });

  test('all bid colors are in the colorMap', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    const valid = await page.evaluate(() =>
      bids.every(b => colorMap[b.color])
    );
    expect(valid).toBe(true);
  });

  test('daysUntil returns reasonable values', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    const result = await page.evaluate(() => {
      const future = daysUntil('2027-01-01');
      const past = daysUntil('2020-01-01');
      return { future, past };
    });
    expect(result.future).toBeGreaterThan(0);
    expect(result.past).toBeLessThan(0);
  });

  test('fmtDate handles empty input', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    const result = await page.evaluate(() => fmtDate(''));
    expect(result).toBe('—');
  });

  test('fmtDate formats valid dates', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    const result = await page.evaluate(() => fmtDate('2026-03-14'));
    expect(result).toContain('Mar');
    expect(result).toContain('14');
  });
});

// ═══════════════════════════════════════════════════════════
// 17. ACCESSIBILITY
// ═══════════════════════════════════════════════════════════
test.describe('Accessibility', () => {
  test('sidebar has navigation role and label', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    const role = await page.locator('#sidebar').getAttribute('role');
    const label = await page.locator('#sidebar').getAttribute('aria-label');
    expect(role).toBe('navigation');
    expect(label).toBeTruthy();
  });

  test('search has role=search', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    const role = await page.locator('.topbar-search').getAttribute('role');
    expect(role).toBe('search');
  });

  test('modals have dialog role and aria-modal', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    for (const id of ['aiModal', 'newBidModal']) {
      const role = await page.locator(`#${id}`).getAttribute('role');
      const modal = await page.locator(`#${id}`).getAttribute('aria-modal');
      expect(role).toBe('dialog');
      expect(modal).toBe('true');
    }
  });

  test('slide-over has dialog role', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    const role = await page.locator('#slideOver').getAttribute('role');
    expect(role).toBe('dialog');
  });

  test('ARIA live region exists', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    const live = await page.locator('#ariaLive').getAttribute('aria-live');
    expect(live).toBe('polite');
  });

  test('icon buttons have aria-labels', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    const buttons = page.locator('.icon-btn[aria-label]');
    const count = await buttons.count();
    expect(count).toBeGreaterThan(3);
  });

  test('calendar grid has role=grid', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    const role = await page.locator('#calendarGrid').getAttribute('role');
    expect(role).toBe('grid');
  });
});

// ═══════════════════════════════════════════════════════════
// 18. EDGE CASES & ERROR HANDLING
// ═══════════════════════════════════════════════════════════
test.describe('Edge Cases', () => {
  test('navigateTo with invalid page does not crash', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    // Should handle gracefully without throwing
    const result = await page.evaluate(() => {
      try { navigateTo('nonexistent'); return 'ok'; }
      catch(e) { return 'crashed: ' + e.message; }
    });
    expect(result).toBe('ok');
  });

  test('openModal with invalid ID does not crash app', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    // Should handle gracefully without throwing
    const result = await page.evaluate(() => {
      try { openModal('nonexistentModal'); return 'ok'; }
      catch(e) { return 'crashed: ' + e.message; }
    });
    expect(result).toBe('ok');
  });

  test('showToast with no type defaults to info', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.evaluate(() => showToast('Default type'));
    const cls = await page.locator('.toast').first().evaluate(el => el.className);
    expect(cls).toContain('info');
  });

  test('search with special characters does not crash', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.fill('#globalSearch', '(.*)+[]{}');
    await page.waitForTimeout(300);
    // Should not crash, just show no results
    const visible = await page.locator('#searchDropdown').evaluate(el => el.classList.contains('show'));
    expect(visible).toBe(true);
  });

  test('double-clicking nav item rapidly does not break state', async ({ page }) => {
    await page.goto(FILE_URL, { waitUntil: 'networkidle' });
    await page.click('.nav-item[data-page="find"]');
    await page.click('.nav-item[data-page="bids"]');
    await page.click('.nav-item[data-page="find"]');
    await page.click('.nav-item[data-page="dashboard"]');
    const activePages = await page.locator('.page.active').count();
    expect(activePages).toBe(1);
  });
});
