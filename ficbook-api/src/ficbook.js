import { getBrowserPage, refreshBrowserState } from "./browser.js";
import {
  CHAPTER_CONTENT_SELECTORS,
  CHAPTER_NOISE_SELECTORS,
  selectChapterContent
} from "./ficbook-content.js";
import { buildFicMetadata } from "./ficbook-metadata.js";
import {
  buildFicbookReadPath,
  normalizeFicId,
  parseFicbookReadPath,
  isFicbookChapterId
} from "./ficbook-routing.js";

const BASE_URL = "https://ficbook.net";
const MIN_REQUEST_INTERVAL_MS = 3000;
const MAX_REQUEST_JITTER_MS = 1500;
const RANDOM_FIC_MAX_ATTEMPTS = 3;

let lastNavigationAt = 0;
let ficbookOperationInProgress = false;

class FicbookError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "FicbookError";
    this.code = code;
  }
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function withFicbookLock(operation) {
  if (ficbookOperationInProgress) {
    throw new FicbookError(
      "Another Ficbook operation is already running",
      "FICBOOK_OPERATION_IN_PROGRESS"
    );
  }

  ficbookOperationInProgress = true;

  try {
    return await operation();
  } finally {
    ficbookOperationInProgress = false;
  }
}

function wordCount(text) {
  return text.split(/\s+/).filter(Boolean).length;
}

function getSizeCategory(size) {
  const match = size.match(
    /(?:^|\s)(?:планируется\s+)?(драббл|мини|миди|макси)(?=$|[\s,])/i
  );

  if (match) {
    return match[1][0].toLocaleUpperCase("ru-RU") +
      match[1].slice(1).toLocaleLowerCase("ru-RU");
  }

  const pageMatch = size.match(/([\d][\d \u00a0]*)\s+страниц(?:а|ы)?/i);

  if (!pageMatch) return null;

  const pages = Number(pageMatch[1].replace(/\D/g, ""));

  if (pages <= 1) return "Драббл";
  if (pages <= 20) return "Мини";
  if (pages <= 70) return "Миди";

  return "Макси";
}

async function ensureFicbookAccess() {
  const state = await refreshBrowserState();

  if (state.manualActionRequired) {
    throw new FicbookError(
      "Ficbook requires manual intervention",
      "FICBOOK_INTERACTION_REQUIRED"
    );
  }

  if (state.status !== "ready") {
    throw new FicbookError(
      `Browser is not ready: ${state.status}`,
      "FICBOOK_BROWSER_UNAVAILABLE"
    );
  }
}

async function openPage(page, path) {
  const target = new URL(path, BASE_URL);

  if (
    target.hostname !== "ficbook.net" &&
    !target.hostname.endsWith(".ficbook.net")
  ) {
    throw new FicbookError(
      "Navigation outside Ficbook is forbidden",
      "UNSAFE_URL"
    );
  }

  const jitter = Math.floor(
    Math.random() * MAX_REQUEST_JITTER_MS
  );

  const delay =
    MIN_REQUEST_INTERVAL_MS +
    jitter -
    (Date.now() - lastNavigationAt);

  if (delay > 0) {
    console.log(`[FICBOOK] Waiting ${(delay / 1000).toFixed(1)}s`);
    await sleep(delay);
  }

  lastNavigationAt = Date.now();

  console.log(`[FICBOOK] Opening ${target.pathname}`);

  const response = await page.goto(target.toString(), {
    waitUntil: "domcontentloaded",
    timeout: 45000
  });

  await page.waitForLoadState("networkidle", {
    timeout: 8000
  }).catch(() => {});

  await ensureFicbookAccess();

  if (response && response.status() >= 400) {
    throw new FicbookError(
      `Ficbook returned HTTP ${response.status()}`,
      "FICBOOK_HTTP_ERROR"
    );
  }

  return page;
}

async function readFicDetails(page, ficId) {
  return page.evaluate(({ ficId }) => {
    // A generic h1 is not enough: 404, search and other Ficbook pages can
    // also contain one. Require the story-specific metadata section.
    const storySection = document.querySelector("section.chapter-info");
    const header = storySection?.querySelector("header") || storySection;
    const title =
      header?.querySelector("h1")?.innerText.trim() ||
      storySection?.querySelector("h1")?.innerText.trim() ||
      document.querySelector("h1")?.innerText.trim();

    if (!storySection || !title) {
      return null;
    }

    const fields = {};

    for (const strong of header.querySelectorAll("strong")) {
      const name = strong.innerText.trim().replace(/:$/, "");
      const value = strong.parentElement?.innerText
        .replace(strong.innerText, "")
        .trim();

      if (value) fields[name] = value;
    }

    const factLines = (header.innerText ?? "")
      .split("\n")
      .map(value => value.trim())
      .filter(Boolean);

    const tags = Array.from(
      header.querySelectorAll('a[href^="/tags/"]')
    )
      .map(el => el.innerText.trim())
      .filter(Boolean);

    return {
      id: ficId,
      title,
      author: Array.from(
        header.querySelectorAll('a[href*="/authors/"]')
      )
        .map(link => link.innerText.trim())
        .find(Boolean) ?? null,

      fandoms: fields["Фэндом"] ? [fields["Фэндом"]] : [],
      pairings: fields["Пэйринг и персонажи"] ?? null,
      description: fields["Описание"] ?? null,
      size: fields["Размер"] ?? null,
      tags,

      genre: factLines.find(line =>
        ["Джен", "Гет", "Слэш", "Фемслэш", "Смешанная"].includes(line)
      ) ?? null,

      rating: factLines.find(line =>
        /^(G|PG|PG-13|R|NC-17|NC-21|NC-18)$/i.test(line)
      ) ?? null,

      status: factLines.find(line =>
        /^(Завершён|В процессе|Заморожен|Закончен)$/i.test(line)
      ) ?? null
    };
  }, { ficId });
}

async function findChapterContent(page) {
  const candidates = await page.evaluate(({ selectors, noiseSelectors }) => {
    const seen = new Set();
    const results = [];

    for (const selector of selectors) {
      let elements;

      try {
        elements = document.querySelectorAll(selector);
      } catch {
        continue;
      }

      for (const element of elements) {
        if (seen.has(element)) continue;
        seen.add(element);

        const style = window.getComputedStyle(element);

        if (
          style.display === "none" ||
          style.visibility === "hidden" ||
          element.getClientRects().length === 0
        ) {
          continue;
        }

        const clone = element.cloneNode(true);

        for (const noiseSelector of noiseSelectors) {
          try {
            clone.querySelectorAll(noiseSelector).forEach(node => node.remove());
          } catch {
            // Keep scanning when Ficbook changes or invalidates one selector.
          }
        }

        const text = clone.innerText || clone.textContent || "";
        if (!text.trim()) continue;

        results.push({
          selector,
          text,
          paragraphCount: clone.querySelectorAll("p").length,
          linkTextLength: Array.from(clone.querySelectorAll("a"))
            .reduce((total, link) => total + (link.innerText || "").length, 0)
        });
      }
    }

    return results;
  }, {
    selectors: CHAPTER_CONTENT_SELECTORS,
    noiseSelectors: CHAPTER_NOISE_SELECTORS
  });

  return selectChapterContent(candidates);
}

async function hasChapterContent(page) {
  return page.evaluate(({ selectors, noiseSelectors }) => {
    for (const selector of selectors) {
      let elements;

      try {
        elements = document.querySelectorAll(selector);
      } catch {
        continue;
      }

      for (const element of elements) {
        const style = window.getComputedStyle(element);

        if (
          style.display === "none" ||
          style.visibility === "hidden" ||
          element.getClientRects().length === 0
        ) {
          continue;
        }

        const clone = element.cloneNode(true);

        for (const noiseSelector of noiseSelectors) {
          try {
            clone.querySelectorAll(noiseSelector).forEach(node => node.remove());
          } catch {
            // Keep the remaining selector fallbacks available.
          }
        }

        const text = clone.innerText || clone.textContent || "";

        if (text.trim().length >= 10) {
          return true;
        }
      }
    }

    return false;
  }, {
    selectors: CHAPTER_CONTENT_SELECTORS,
    noiseSelectors: CHAPTER_NOISE_SELECTORS
  });
}

async function collectChapterLinks(page, ficId) {
  const anchors = await page.locator("a[href]").evaluateAll(elements =>
    elements.map(anchor => ({
      href: anchor.href,
      title: anchor.innerText.trim() ||
        anchor.getAttribute("aria-label") ||
        null
    }))
  );

  const seen = new Set();
  const links = [];

  for (const anchor of anchors) {
    try {
      const url = new URL(anchor.href, BASE_URL);

      if (
        url.hostname !== "ficbook.net" &&
        !url.hostname.endsWith(".ficbook.net")
      ) {
        continue;
      }

      const route = parseFicbookReadPath(url.pathname);

      // Work ID is opaque (numeric or UUID). A chapter link must have a
      // numeric part index; this intentionally excludes /comments and
      // other non-chapter routes below the work URL.
      if (
        !route ||
        route.ficId !== String(ficId) ||
        !isFicbookChapterId(route.chapterId)
      ) {
        continue;
      }

      const path = url.pathname;

      if (seen.has(path)) continue;

      seen.add(path);
      links.push({
        url: path,
        title: anchor.title
      });
    } catch {
      // Ignore malformed anchors and keep scanning other chapter links.
    }
  }

  const currentUrl = new URL(page.url());
  const currentRoute = parseFicbookReadPath(currentUrl.pathname);

  // One-part works render their text without a chapter navigation list.
  if (
    links.length === 0 &&
    currentRoute?.ficId === String(ficId) &&
    currentRoute.chapterId === null
  ) {
    const hasContent = await hasChapterContent(page);

    if (hasContent) {
      console.log("[FICBOOK] Single-part work detected: " + ficId);

      return [{
        url: currentUrl.pathname,
        title: "Часть 1"
      }];
    }
  }

  // If Ficbook opened a specific numeric chapter directly, include it even
  // when the chapter navigation list does not contain a link to this page.
  if (
    currentRoute?.ficId === String(ficId) &&
    isFicbookChapterId(currentRoute.chapterId) &&
    !links.some(item => item.url === currentUrl.pathname)
  ) {
    links.unshift({
      url: currentUrl.pathname,
      title: null
    });
  }

  console.log(
    "[FICBOOK] Chapter links collected for " +
    ficId +
    ": " +
    links.length
  );

  return links;
}

async function extractChapterText(page) {
  const candidate = await findChapterContent(page);

  if (!candidate) {
    throw new FicbookError(
      "Could not extract chapter text",
      "CHAPTER_TEXT_NOT_FOUND"
    );
  }

  console.log(
    "[FICBOOK] Chapter body extracted from " +
    candidate.selector +
    " (" +
    candidate.text.length +
    " characters)"
  );

  return candidate.text;
}

async function readChapter(page, link, index) {
  console.log(
    `[FICBOOK] Reading chapter ${index + 1}: ${link.url}`
  );

  if (new URL(page.url()).pathname !== link.url) {
    await openPage(page, link.url);
  } else {
    await ensureFicbookAccess();
  }

  const text = await extractChapterText(page);

  const pageTitle = await page
    .locator("section.chapter-info h1")
    .first()
    .innerText()
    .catch(() => null);

  const chapter = {
    number: index + 1,
    title: link.title || pageTitle || `Часть ${index + 1}`,
    url: `${BASE_URL}${link.url}`,
    totalWords: wordCount(text),
    text
  };

  console.log(
    `[FICBOOK] Chapter ${index + 1} loaded: ${chapter.totalWords} words`
  );

  return chapter;
}

const RANDOM_WORK_LABEL = /случайн(?:ая|ый)\s+(?:работа|фанфик)|random\s+(?:work|fic)/i;

const RANDOM_WORK_STRATEGIES = [
  {
    name: "accessible-link",
    locate: page => page.getByRole("link", { name: RANDOM_WORK_LABEL })
  },
  {
    name: "accessible-button",
    locate: page => page.getByRole("button", { name: RANDOM_WORK_LABEL })
  },
  {
    name: "aria-label",
    selector: 'a[aria-label*="случайн" i], button[aria-label*="случайн" i], [role="link"][aria-label*="случайн" i], [role="button"][aria-label*="случайн" i]'
  },
  {
    name: "title",
    selector: 'a[title*="случайн" i], button[title*="случайн" i], [role="link"][title*="случайн" i], [role="button"][title*="случайн" i]'
  },
  {
    name: "random-href",
    selector: 'a[href*="random" i], a[href*="случайн" i], [data-action*="random" i], [data-testid*="random" i]'
  },
  {
    name: "visible-text",
    locate: page => page.getByText(RANDOM_WORK_LABEL)
  }
];

async function findRandomWorkControl(page) {
  for (const strategy of RANDOM_WORK_STRATEGIES) {
    let locator;

    try {
      locator = strategy.locate
        ? strategy.locate(page)
        : page.locator(strategy.selector);
    } catch {
      continue;
    }

    const count = await locator.count().catch(() => 0);

    for (let index = 0; index < count; index += 1) {
      const candidate = locator.nth(index);
      const visible = await candidate.isVisible().catch(() => false);
      if (!visible) continue;

      const target = await candidate.evaluate(element => {
        const control = element.closest(
          'a, button, [role="link"], [role="button"], [onclick], [data-action]'
        ) || element;

        const href = control.getAttribute("href") || "";
        let safeHref = true;

        if (href && !href.startsWith("#")) {
          try {
            const url = new URL(href, location.href);
            safeHref =
              url.protocol === "https:" &&
              (
                url.hostname === "ficbook.net" ||
                url.hostname.endsWith(".ficbook.net")
              );
          } catch {
            safeHref = false;
          }
        }

        return {
          label: [
            control.innerText,
            control.getAttribute("aria-label"),
            control.getAttribute("title"),
            control.getAttribute("data-action"),
            control.getAttribute("data-testid")
          ].filter(Boolean).join(" "),
          href,
          safeHref
        };
      }).catch(() => null);

      if (!target || !target.safeHref) continue;

      const labelMatches = RANDOM_WORK_LABEL.test(target.label);
      const hrefMatches = /random|случайн/i.test(target.href);

      if (!labelMatches && !hrefMatches) continue;

      return {
        locator: candidate,
        strategy: strategy.name
      };
    }
  }

  return null;
}

export async function pickRandomFicMetadata() {
  return withFicbookLock(async () => {
    const page = getBrowserPage();
    let ficId = null;
    let details = null;
    let lastObservedPage = null;

    for (
      let attempt = 1;
      attempt <= RANDOM_FIC_MAX_ATTEMPTS;
      attempt += 1
    ) {
      await ensureFicbookAccess();

      if (new URL(page.url()).pathname !== "/") {
        await openPage(page, "/");
      }

      console.log(
        `[FICBOOK] Random selection attempt ${attempt}/${RANDOM_FIC_MAX_ATTEMPTS}`
      );

      const randomControl = await findRandomWorkControl(page);
      let randomControlClicked = false;

      if (randomControl) {
        console.log(
          "[FICBOOK] Random-work control matched: " +
          randomControl.strategy
        );

        try {
          const [navigation] = await Promise.all([
            page.waitForNavigation({
              waitUntil: "domcontentloaded",
              timeout: 30000
            }),
            randomControl.locator.click({ timeout: 20000 })
          ]);

          randomControlClicked = true;

          console.log(
            "[FICBOOK] Random control navigated to: " +
            (navigation?.url() ?? page.url())
          );
        } catch (error) {
          console.warn(
            "[FICBOOK] Random-work control did not complete navigation; " +
            "will try the direct random route: " +
            error.message
          );
        }
      } else {
        console.warn(
          "[FICBOOK] Random-work control was not found; " +
          "will try the direct random route."
        );
      }

      if (randomControlClicked) {
        await page.waitForLoadState("networkidle", {
          timeout: 8000
        }).catch(() => {});
      }

      let currentRoute = parseFicbookReadPath(
        new URL(page.url()).pathname
      );

      let candidateDetails = currentRoute
        ? await readFicDetails(page, currentRoute.ficId)
        : null;

      // If the homepage control did not open an actual work page, use
      // Ficbook's direct random route as a fallback. The route ID format is
      // intentionally irrelevant; the loaded work page is the validation.
      if (!candidateDetails) {
        console.warn(
          "[FICBOOK] Random control did not open a verified work page; " +
          "trying /randomfic. Current URL: " +
          page.url()
        );

        await openPage(page, "/randomfic");

        await page.waitForLoadState("networkidle", {
          timeout: 8000
        }).catch(() => {});

        await ensureFicbookAccess();

        currentRoute = parseFicbookReadPath(
          new URL(page.url()).pathname
        );

        candidateDetails = currentRoute
          ? await readFicDetails(page, currentRoute.ficId)
          : null;
      }

      if (currentRoute && candidateDetails) {
        ficId = currentRoute.ficId;
        details = candidateDetails;

        console.log(
          "[FICBOOK] Verified work page: " +
          page.url() +
          " — " +
          details.title
        );

        break;
      }

      lastObservedPage = {
        url: page.url(),
        title: await page.title().catch(() => null)
      };

      console.warn(
        "[FICBOOK] Random selection did not open a verified work page. " +
        `Attempt ${attempt}/${RANDOM_FIC_MAX_ATTEMPTS}; ` +
        "URL: " +
        lastObservedPage.url +
        "; title: " +
        (lastObservedPage.title ?? "unknown")
      );
    }

    if (!ficId || !details) {
      throw new FicbookError(
        "Ficbook did not open a verified work page after " +
        RANDOM_FIC_MAX_ATTEMPTS +
        " attempts. Last URL: " +
        (lastObservedPage?.url ?? page.url()) +
        "; page title: " +
        (lastObservedPage?.title ?? "unknown"),
        "RANDOM_FIC_NOT_OPENED"
      );
    }

    console.log("[FICBOOK] Selected random work: " + ficId);

    details.sizeCategory = getSizeCategory(details.size ?? "");

    const chapterLinks = await collectChapterLinks(page, ficId);

    if (chapterLinks.length === 0) {
      throw new FicbookError(
        "No chapter links found. Refusing to return an incomplete work.",
        "CHAPTER_LINKS_NOT_FOUND"
      );
    }

    const metadata = buildFicMetadata(details, {
      url: BASE_URL + buildFicbookReadPath(ficId),
      chapterCount: chapterLinks.length
    });

    console.log(
      "[FICBOOK] Metadata ready: " +
      metadata.title +
      ", " +
      metadata.chapterCount +
      " chapter(s), " +
      (metadata.pageCount ?? "unknown") +
      " pages, " +
      (metadata.declaredWordCount ?? "unknown") +
      " words declared by Ficbook"
    );

    return metadata;
  });
}

export async function getFicById(ficId) {
  const id = normalizeFicId(ficId);

  if (!id) {
    throw new FicbookError(
      "Invalid fanfic ID",
      "INVALID_FIC_ID"
    );
  }

  return withFicbookLock(async () => {
    const page = getBrowserPage();
    const ficPath = buildFicbookReadPath(id);

    await ensureFicbookAccess();

    if (new URL(page.url()).pathname !== ficPath) {
      await openPage(page, ficPath);
    }

    const currentRoute = parseFicbookReadPath(
      new URL(page.url()).pathname
    );

    if (!currentRoute) {
      throw new FicbookError(
        "Ficbook did not open a story page for ID: " + id,
        "FIC_NOT_FOUND"
      );
    }

    // Ficbook may canonicalize an alias to another ID. Continue with the ID
    // from the page that actually opened, not the requested alias.
    const actualFicId = currentRoute.ficId;
    const details = await readFicDetails(page, actualFicId);

    if (!details) {
      throw new FicbookError(
        "Ficbook opened a route without story metadata: " + page.url(),
        "FIC_NOT_FOUND"
      );
    }

    details.sizeCategory = getSizeCategory(details.size ?? "");

    const chapterLinks = await collectChapterLinks(page, actualFicId);

    if (chapterLinks.length === 0) {
      throw new FicbookError(
        "No chapter links found. Refusing to return an incomplete work.",
        "CHAPTER_LINKS_NOT_FOUND"
      );
    }

    console.log(
      "[FICBOOK] Loading full work " +
      id +
      ": " +
      chapterLinks.length +
      " chapter(s)"
    );

    const chapters = [];

    for (let index = 0; index < chapterLinks.length; index += 1) {
      const chapter = await readChapter(
        page,
        chapterLinks[index],
        index
      );

      chapters.push(chapter);
    }

    if (chapters.length !== chapterLinks.length) {
      throw new FicbookError(
        "Not all discovered chapters were loaded",
        "INCOMPLETE_FIC"
      );
    }

    const totalWords = chapters.reduce(
      (sum, chapter) => sum + chapter.totalWords,
      0
    );

    const fullText = chapters
      .map(chapter =>
        "===== " + chapter.title + " =====\n\n" + chapter.text
      )
      .join("\n\n");

    const metadata = buildFicMetadata(details, {
      url: BASE_URL + buildFicbookReadPath(actualFicId),
      chapterCount: chapters.length
    });

    console.log(
      "[FICBOOK] Complete: " +
      chapters.length +
      " chapters, " +
      totalWords +
      " words"
    );

    return {
      ...metadata,
      totalWords,
      totalCharacters: fullText.length,
      chapters,
      fullText,
      isComplete: true
    };
  });
}
