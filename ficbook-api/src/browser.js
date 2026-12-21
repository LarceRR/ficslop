import { chromium } from "patchright";

const USER_DATA_DIR =
  process.env.FICBOOK_USER_DATA_DIR ?? "./.ficbook-profile";

const HEADLESS = process.env.FICBOOK_HEADLESS === "true";

const state = {
  status: "not_started",
  reason: null,
  manualActionRequired: false,
  httpStatus: null,
  title: null,
  url: null,
  error: null,
  checkedAt: null
};

let browserContext = null;
let page = null;
let lastNavigationStatus = null;

const CHALLENGE_SELECTORS = [
  'iframe[src*="captcha"]',
  'iframe[src*="challenge"]',
  'input[name*="captcha"]',
  '#challenge-form',
  '.cf-browser-verification'
].join(", ");

const CHALLENGE_TITLE =
  /just a moment|attention required|checking your browser|один момент|проверка безопасности/i;

const CHALLENGE_TEXT =
  /verify you are human|checking your browser|проверка безопасности/i;

const AGE_NOTICE =
  /текст фанфика не предназначен для лиц младше 18 лет/i;

function updateState(values) {
  Object.assign(state, values, {
    checkedAt: new Date().toISOString()
  });
}

async function confirmAgeNoticeIfPresent() {
  const dialog = page.getByRole("dialog").first();

  if (await dialog.count() === 0) {
    return { detected: false, confirmed: false };
  }

  const notice = dialog.getByText(AGE_NOTICE).first();

  const noticeVisible = await notice
    .isVisible()
    .catch(() => false);

  if (!noticeVisible) {
    return { detected: false, confirmed: false };
  }

  console.log("[BROWSER] Age confirmation detected.");

  // Ищем исключительно кнопку подтверждения 18+.
  let confirmButton = dialog
    .getByRole("button", {
      name: /Мне есть 18 лет/i
    })
    .first();

  // Запасной вариант, если кнопка реализована через div или span.
  if (await confirmButton.count() === 0) {
    confirmButton = dialog
      .getByText(/Мне есть 18 лет/i)
      .first();
  }

  if (await confirmButton.count() === 0) {
    console.error(
      '[BROWSER] Positive age confirmation button was not found.'
    );

    return {
      detected: true,
      confirmed: false,
      error: "AGE_CONFIRMATION_BUTTON_NOT_FOUND"
    };
  }

  try {
    console.log(
      '[BROWSER] Clicking "Мне есть 18 лет"...'
    );

    await confirmButton.click({
      timeout: 8000
    });

    await notice.waitFor({
      state: "hidden",
      timeout: 10000
    });

    console.log(
      "[BROWSER] Age confirmation completed successfully."
    );

    return {
      detected: true,
      confirmed: true
    };

  } catch (error) {
    console.error(
      "[BROWSER] Age confirmation failed:",
      error.message
    );

    return {
      detected: true,
      confirmed: false,
      error: error.message
    };
  }
}

export async function refreshBrowserState() {
  if (!page || page.isClosed()) {
    updateState({
      status: "closed",
      manualActionRequired: false,
      reason: "BROWSER_CLOSED"
    });

    return getBrowserState();
  }

  try {
    let currentUrl = new URL(page.url());
    let title = await page.title().catch(() => null);

    // Сначала проверяем Cloudflare.
    let challengeCount = await page
      .locator(CHALLENGE_SELECTORS)
      .count()
      .catch(() => 0);

    let bodyText = await page
      .locator("body")
      .innerText({ timeout: 2000 })
      .catch(() => "");

    let isChallenge =
      challengeCount > 0 ||
      CHALLENGE_TITLE.test(title ?? "") ||
      CHALLENGE_TITLE.test(currentUrl.pathname) ||
      CHALLENGE_TEXT.test(bodyText);

    if (isChallenge) {
      updateState({
        status: "manual_intervention_required",
        reason: "CLOUDFLARE_CHALLENGE",
        manualActionRequired: true,
        title,
        url: page.url(),
        httpStatus: lastNavigationStatus,
        error: null
      });

      return getBrowserState();
    }

    // Автоматически подтверждаем возраст.
    const ageConfirmation =
      await confirmAgeNoticeIfPresent();

    if (
      ageConfirmation.detected &&
      !ageConfirmation.confirmed
    ) {
      updateState({
        status: "manual_intervention_required",
        reason: "AGE_CONFIRMATION_REQUIRED",
        manualActionRequired: true,
        title,
        url: page.url(),
        httpStatus: lastNavigationStatus,
        error: ageConfirmation.error ?? null
      });

      return getBrowserState();
    }

    // После нажатия заново проверяем состояние страницы.
    currentUrl = new URL(page.url());
    title = await page.title().catch(() => null);

    challengeCount = await page
      .locator(CHALLENGE_SELECTORS)
      .count()
      .catch(() => 0);

    bodyText = await page
      .locator("body")
      .innerText({ timeout: 2000 })
      .catch(() => "");

    isChallenge =
      challengeCount > 0 ||
      CHALLENGE_TITLE.test(title ?? "") ||
      CHALLENGE_TITLE.test(currentUrl.pathname) ||
      CHALLENGE_TEXT.test(bodyText);

    if (isChallenge) {
      updateState({
        status: "manual_intervention_required",
        reason: "CLOUDFLARE_CHALLENGE",
        manualActionRequired: true,
        title,
        url: page.url(),
        httpStatus: lastNavigationStatus,
        error: null
      });

      return getBrowserState();
    }

    // Проверяем, исчезло ли окно 18+.
    const ageNoticeVisible = await page
      .getByRole("dialog")
      .getByText(AGE_NOTICE)
      .first()
      .isVisible()
      .catch(() => false);

    if (ageNoticeVisible) {
      updateState({
        status: "manual_intervention_required",
        reason: "AGE_CONFIRMATION_REQUIRED",
        manualActionRequired: true,
        title,
        url: page.url(),
        httpStatus: lastNavigationStatus,
        error: "Age confirmation dialog is still visible"
      });

      return getBrowserState();
    }

    const isFicbook =
      currentUrl.protocol === "https:" &&
      (
        currentUrl.hostname === "ficbook.net" ||
        currentUrl.hostname.endsWith(".ficbook.net")
      );

    if (lastNavigationStatus === 403) {
      updateState({
        status: "manual_intervention_required",
        reason: "HTTP_403",
        manualActionRequired: true,
        title,
        url: page.url(),
        httpStatus: 403,
        error: "Ficbook returned HTTP 403"
      });

      return getBrowserState();
    }

    if (!isFicbook) {
      updateState({
        status: "error",
        reason: "UNEXPECTED_DOMAIN",
        manualActionRequired: false,
        title,
        url: page.url(),
        error: "Browser navigated outside Ficbook domain"
      });

      return getBrowserState();
    }

    if (
      lastNavigationStatus !== null &&
      lastNavigationStatus >= 400
    ) {
      updateState({
        status: "error",
        reason: "HTTP_ERROR",
        manualActionRequired: false,
        title,
        url: page.url(),
        httpStatus: lastNavigationStatus,
        error: `Ficbook returned HTTP ${lastNavigationStatus}`
      });

      return getBrowserState();
    }

    updateState({
      status: "ready",
      reason: null,
      manualActionRequired: false,
      title,
      url: page.url(),
      httpStatus: lastNavigationStatus,
      error: null
    });

  } catch (error) {
    updateState({
      status: "error",
      reason: "STATE_CHECK_FAILED",
      manualActionRequired: false,
      error: error.message
    });
  }

  return getBrowserState();
}

export async function startBrowser() {
  if (browserContext && page && !page.isClosed()) {
    return browserContext;
  }

  updateState({
    status: "starting",
    reason: null,
    manualActionRequired: false,
    error: null
  });

  try {
    console.log("[BROWSER] Launching Chrome...");

    browserContext = await chromium.launchPersistentContext(
      USER_DATA_DIR,
      {
        headless: HEADLESS,
        channel: "chrome",
        locale: "ru-RU",
        timezoneId: "Europe/Moscow",
        viewport: null,
        args: [
          "--no-first-run",
          "--no-default-browser-check"
        ]
      }
    );

    browserContext.on("close", () => {
      browserContext = null;
      page = null;

      if (state.status !== "stopping") {
        updateState({
          status: "closed",
          reason: "BROWSER_CLOSED",
          manualActionRequired: false
        });
      }

      console.log("[BROWSER] Browser context closed");
    });

    page =
      browserContext.pages()[0] ??
      await browserContext.newPage();

    page.on("response", response => {
      try {
        if (
          response.request().isNavigationRequest() &&
          response.frame() === page.mainFrame()
        ) {
          lastNavigationStatus = response.status();
        }
      } catch {
        // Ignore responses from frames that have already navigated.
      }
    });

    updateState({
      status: "navigating"
    });

    console.log("[BROWSER] Opening Ficbook...");

    const response = await page.goto(
      "https://ficbook.net/",
      {
        waitUntil: "domcontentloaded",
        timeout: 45000
      }
    );

    lastNavigationStatus = response?.status() ?? null;

    await refreshBrowserState();

    console.log(
      `[BROWSER] State: ${state.status}; reason: ${state.reason ?? "none"}; HTTP: ${state.httpStatus}`
    );

    if (state.manualActionRequired) {
      console.log(
        "[BROWSER] Manual intervention required. Browser remains open."
      );
    } else if (state.status === "ready") {
      console.log("[BROWSER] Ficbook is accessible.");
    }

    return browserContext;

  } catch (error) {
    updateState({
      status: "error",
      reason: "BROWSER_START_FAILED",
      manualActionRequired: false,
      error: error.message
    });

    console.error("[BROWSER ERROR]", error);

    throw error;
  }
}

export function getBrowserPage() {
  if (!page || page.isClosed()) {
    throw new Error("Browser page is not available");
  }

  return page;
}

export function getBrowserState() {
  return { ...state };
}

export async function closeBrowser() {
  if (!browserContext) return;

  updateState({
    status: "stopping",
    reason: null,
    manualActionRequired: false
  });

  await browserContext.close();

  browserContext = null;
  page = null;

  updateState({
    status: "stopped"
  });
}

export async function inspectCurrentChapter(path) {
  if (!page || page.isClosed()) {
    throw new Error("Browser page is unavailable");
  }

  const target = new URL(path, "https://ficbook.net");

  if (
    target.hostname !== "ficbook.net" ||
    !/^\/readfic\/\d+\/\d+$/.test(target.pathname)
  ) {
    throw new Error("Invalid Ficbook chapter URL");
  }

  const response = await page.goto(target.toString(), {
    waitUntil: "domcontentloaded",
    timeout: 45000
  });

  lastNavigationStatus = response?.status() ?? null;

  await page.waitForLoadState("networkidle", {
    timeout: 8000
  }).catch(() => {});

  await refreshBrowserState();

  if (state.manualActionRequired) {
    throw new Error("Ficbook requires manual intervention");
  }

  return page.evaluate(() => {
    const selectors = [
      "#part_content",
      "#chapter-content",
      ".chapter-content",
      ".chapter-text",
      ".text-content",
      ".fanfic-text",
      ".part-content",
      "article .text",
      ".content .text",
      ".chapter .text",
      '[itemprop="articleBody"]',
      "main"
    ];

    const candidates = selectors.map(selector => {
      const elements = Array.from(
        document.querySelectorAll(selector)
      );

      const element = elements[0];

      return {
        selector,
        count: elements.length,
        textLength: element?.innerText?.length ?? 0,
        textPreview: element?.innerText?.slice(0, 600) ?? "",
        htmlPreview: element?.outerHTML?.slice(0, 1200) ?? ""
      };
    });

    const containers = Array.from(
      document.querySelectorAll("article, section, div")
    )
      .map(element => ({
        tag: element.tagName,
        id: element.id || null,
        className:
          typeof element.className === "string"
            ? element.className.slice(0, 200)
            : null,
        textLength: element.innerText?.length ?? 0,
        preview: element.innerText?.slice(0, 500) ?? ""
      }))
      .filter(item => item.textLength > 300)
      .sort((a, b) => b.textLength - a.textLength)
      .slice(0, 12);

    return {
      documentTitle: document.title,
      headings: Array.from(
        document.querySelectorAll("h1, h2, h3")
      ).map(el => ({
        tag: el.tagName,
        text: el.innerText.trim()
      })),
      candidates,
      containers
    };
  });
}