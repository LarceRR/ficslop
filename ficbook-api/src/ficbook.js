import { getBrowserPage, refreshBrowserState } from "./browser.js";

const BASE_URL = "https://ficbook.net";
const MIN_REQUEST_INTERVAL_MS = 3000;
const MAX_REQUEST_JITTER_MS = 1500;

let lastNavigationAt = 0;
let pickInProgress = false;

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

function normalizeText(text) {
  return String(text ?? "")
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim();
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
    const header =
      document.querySelector("section.chapter-info > header") ||
      document.querySelector("section.chapter-info header");

    const title =
      header?.querySelector("h1")?.innerText.trim() ||
      document.querySelector("h1")?.innerText.trim();

    if (!title) {
      return null;
    }

    const fields = {};

    for (const strong of header?.querySelectorAll("strong") ?? []) {
      const name = strong.innerText.trim().replace(/:$/, "");
      const value = strong.parentElement?.innerText
        .replace(strong.innerText, "")
        .trim();

      if (value) fields[name] = value;
    }

    const factLines = (header?.innerText ?? "")
      .split("\n")
      .map(value => value.trim())
      .filter(Boolean);

    const tags = Array.from(
      header?.querySelectorAll('a[href^="/tags/"]') ?? []
    )
      .map(el => el.innerText.trim())
      .filter(Boolean);

    return {
      id: ficId,
      title,
      author: Array.from(
        header?.querySelectorAll('a[href*="/authors/"]') ?? []
      )
        .map(link => link.innerText.trim())
        .find(Boolean) ?? null,

      fandoms: fields["Фэндом"] ? [fields["Фэндом"]] : [],
      pairings: fields["Пэйринг и персонажи"] ?? null,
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

async function collectChapterLinks(page, ficId) {
  const links = await page.locator("a[href]").evaluateAll(
    (anchors, id) => {
      const seen = new Set();

      return anchors.flatMap(anchor => {
        try {
          const url = new URL(anchor.href, location.origin);
          const parts = url.pathname.split("/").filter(Boolean);

          if (
            url.hostname !== location.hostname ||
            parts.length !== 3 ||
            parts[0] !== "readfic" ||
            parts[1] !== id ||
            !/^\d+$/.test(parts[2])
          ) {
            return [];
          }

          const path = url.pathname;

          if (seen.has(path)) return [];

          seen.add(path);

          return [{
            url: path,
            title: anchor.innerText.trim() ||
              anchor.getAttribute("aria-label") ||
              null
          }];
        } catch {
          return [];
        }
      });
    },
    String(ficId)
  );

  const currentUrl = new URL(page.url());
  const currentParts = currentUrl.pathname.split("/").filter(Boolean);

  // Одночастный фанфик:
  // Ficbook сразу отображает текст на странице /readfic/{ficId}.
  if (
    links.length === 0 &&
    currentParts.length === 2 &&
    currentParts[0] === "readfic" &&
    currentParts[1] === String(ficId)
  ) {
    const contentSelectors = [
      "#content",
      '[itemprop="articleBody"]',
      "#part_content",
      "#chapter-content",
      ".chapter-content",
      ".chapter-text",
      ".text-content",
      ".fanfic-text",
      ".part-content",
      "article .text",
      ".content .text",
      ".chapter .text"
    ];

    for (const selector of contentSelectors) {
      const locator = page.locator(selector).first();

      if (await locator.count() === 0) continue;

      const text = await locator.innerText({
        timeout: 4000
      }).catch(() => "");

      if (text.trim().length > 0) {
        console.log(
          `[FICBOOK] Single-part work detected: ${ficId}`
        );

        return [{
          url: currentUrl.pathname,
          title: "Часть 1"
        }];
      }
    }
  }

  // Если Ficbook сразу открыл страницу отдельной главы,
  // добавляем её даже при отсутствии ссылки в навигации.
  if (
    currentParts.length === 3 &&
    currentParts[0] === "readfic" &&
    currentParts[1] === String(ficId) &&
    /^\d+$/.test(currentParts[2]) &&
    !links.some(item => item.url === currentUrl.pathname)
  ) {
    links.unshift({
      url: currentUrl.pathname,
      title: null
    });
  }

  return links;
}

async function extractChapterText(page) {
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
    ".chapter .text"
  ];

  for (const selector of selectors) {
    const locator = page.locator(selector).first();

    if (await locator.count() === 0) continue;

    const text = await locator.innerText({
      timeout: 4000
    }).catch(() => "");

    if (text.trim().length > 0) {
      return text.trim();
    }
  }

  const fallback = await page.evaluate(() => {
    const candidates = [];

    for (const element of document.querySelectorAll(
      "div, article, section"
    )) {
      if (element.querySelector("h1")) continue;

      const paragraphs = element.querySelectorAll("p");

      if (paragraphs.length < 2) continue;

      const text = Array.from(paragraphs)
        .map(p => p.innerText || "")
        .filter(Boolean)
        .join("\n\n")
        .trim();

      if (text.length > 100) {
        candidates.push({
          text,
          length: text.length
        });
      }
    }

    candidates.sort((a, b) => b.length - a.length);

    return candidates[0]?.text ?? "";
  });

  if (!fallback.trim()) {
    throw new FicbookError(
      "Could not extract chapter text",
      "CHAPTER_TEXT_NOT_FOUND"
    );
  }

  return fallback.trim();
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

export async function pickRandomFic() {
  if (pickInProgress) {
    throw new FicbookError(
      "Another Ficbook request is already running",
      "PICK_IN_PROGRESS"
    );
  }

  pickInProgress = true;

  try {
    const page = getBrowserPage();

    await ensureFicbookAccess();

    if (new URL(page.url()).pathname !== "/") {
      await openPage(page, "/");
    }

    console.log("[FICBOOK] Looking for random-work link...");

    const searchBox = page.getByRole("searchbox").first();

    if (await searchBox.count() > 0) {
      await searchBox.click();
    }

    const randomLink = page
      .getByRole("link", { name: /Случайная работа/i })
      .first();

    if (await randomLink.count() === 0) {
      throw new FicbookError(
        'Ficbook random-work link was not found. The site UI may have changed.',
        "RANDOM_LINK_NOT_FOUND"
      );
    }

    await randomLink.click({ timeout: 20000 });

    await page.waitForLoadState("domcontentloaded", {
      timeout: 30000
    }).catch(() => {});

    await page.waitForLoadState("networkidle", {
      timeout: 8000
    }).catch(() => {});

    await ensureFicbookAccess();

    const currentUrl = new URL(page.url());
    const parts = currentUrl.pathname.split("/").filter(Boolean);

    if (parts[0] !== "readfic" || !parts[1]) {
      throw new FicbookError(
        `Random-work link did not open a fanfic: ${currentUrl.pathname}`,
        "RANDOM_FIC_NOT_OPENED"
      );
    }

    const ficId = parts[1];

    console.log(`[FICBOOK] Selected random work: ${ficId}`);

    const details = await readFicDetails(page, ficId);

    if (!details) {
      throw new FicbookError(
        "Could not read fanfic metadata",
        "FIC_METADATA_NOT_FOUND"
      );
    }

    details.sizeCategory = getSizeCategory(details.size ?? "");

    console.log(`[FICBOOK] Selected: ${details.title}`);

    const chapterLinks = await collectChapterLinks(page, ficId);

    if (chapterLinks.length === 0) {
      throw new FicbookError(
        "No chapter links found. Refusing to return an incomplete work.",
        "CHAPTER_LINKS_NOT_FOUND"
      );
    }

    console.log(
      `[FICBOOK] Discovered ${chapterLinks.length} chapter(s)`
    );

    const chapters = [];

    for (let index = 0; index < chapterLinks.length; index++) {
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
        `===== ${chapter.title} =====\n\n${chapter.text}`
      )
      .join("\n\n");

    console.log(
      `[FICBOOK] Complete: ${chapters.length} chapters, ${totalWords} words`
    );

    return {
      ...details,
      url: `${BASE_URL}/readfic/${ficId}`,
      chapterCount: chapters.length,
      totalWords,
      totalCharacters: fullText.length,
      chapters,
      fullText,
      isComplete: true
    };

  } finally {
    pickInProgress = false;
  }
}