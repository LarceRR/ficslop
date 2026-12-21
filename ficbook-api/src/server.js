import http from "node:http";
import {
  startBrowser,
  getBrowserState,
  refreshBrowserState,
  closeBrowser,
  inspectCurrentChapter
} from "./browser.js";
import {
  getAuthSession,
  validateAuthSession
} from "./auth-sessions.js";
import {
  handleRandomFicMetadata,
  handleFicById
} from "./routes/fanfics.js";

const HOST = process.env.HOST || "0.0.0.0";
const PORT = Number(process.env.PORT || 3000);

function sendJson(res, statusCode, data, headers = {}) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...headers
  });

  res.end(JSON.stringify(data));
}

function getCookie(req, name) {
  for (const part of (req.headers.cookie || "").split(";")) {
    const separator = part.indexOf("=");

    if (separator < 0) continue;

    if (part.slice(0, separator).trim() === name) {
      return part.slice(separator + 1).trim();
    }
  }

  return null;
}

function sendAuthPage(res, token) {
  const iframeUrl =
    "http://127.0.0.1:6080/vnc.html?autoconnect=true&resize=scale&path=websockify";

  res.writeHead(200, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy":
      "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-src http://127.0.0.1:6080; frame-ancestors 'none'",
    "Set-Cookie":
      `ficbook_auth=${token}; HttpOnly; SameSite=Strict; Path=/api/v1; Max-Age=900`
  });

  res.end(`<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Ficbook — ручная проверка</title>
<style>
*{box-sizing:border-box}
body{margin:0;padding:24px;background:#111;color:#eee;font-family:Arial,sans-serif}
main{max-width:1200px;margin:auto}
h1{font-size:24px}
p{color:#bbb;line-height:1.6}
iframe{width:100%;height:75vh;border:1px solid #444;border-radius:8px;background:#000}
.status{padding:14px;margin:18px 0;background:#222;border-radius:8px}
.success{color:#76df9b}
</style>
</head>
<body>
<main>
<h1>Проверка Ficbook</h1>
<p>Это браузер Chrome, который использует Ficbook API.</p>
<p>Подключитесь к VNC с помощью своего пароля. Если Ficbook показывает проверку безопасности или подтверждение 18+, выполните это действие самостоятельно в открытом браузере.</p>

<div class="status" id="status">Проверяем состояние браузера...</div>

<iframe
  src="${iframeUrl}"
  title="Ficbook browser"
  allow="clipboard-read; clipboard-write"
></iframe>

<p>После восстановления доступа система автоматически обнаружит это.</p>
</main>

<script>
const statusElement = document.getElementById("status");

async function checkStatus() {
  let shouldRetry = true;

  try {
    const response = await fetch("/api/v1/auth/status", {
      cache: "no-store",
      credentials: "same-origin"
    });

    const data = await response.json();

    if (response.status === 401) {
      statusElement.textContent =
        "Ссылка истекла. Запросите новую ссылку из workflow.";
      shouldRetry = false;
    } else if (data.status === "ready") {
      statusElement.className = "status success";
      statusElement.textContent =
        "Ficbook доступен! Проверка пройдена. Workflow может продолжаться.";
      shouldRetry = false;
    } else if (data.status === "manual_intervention_required") {
      statusElement.textContent =
        "Ожидаем ручную проверку: " + data.reason;
    } else if (data.status === "error" || data.status === "closed") {
      statusElement.textContent =
        "Ошибка браузера: " + (data.browser?.error || data.status);
    } else {
      statusElement.textContent =
        "Состояние браузера: " + data.status;
    }
  } catch (error) {
    statusElement.textContent =
      "Не удалось проверить состояние API: " + error.message;
  }

  if (shouldRetry) {
    setTimeout(checkStatus, 3000);
  }
}

checkStatus();
</script>
</body>
</html>`);
}

async function handleBrowserAuthStatus(req, res) {
  const token = getCookie(req, "ficbook_auth");

  if (!validateAuthSession(token)) {
    return sendJson(res, 401, {
      success: false,
      error: "AUTH_SESSION_EXPIRED"
    });
  }

  const state = await refreshBrowserState();

  return sendJson(
    res,
    state.status === "ready" ? 200 : 202,
    {
      success: state.status === "ready",
      status: state.status,
      reason: state.reason,
      browser: state
    }
  );
}

async function handleWorkflowAuthStatus(url, res) {
  const token = url.searchParams.get("token");
  const session = getAuthSession(token);

  if (!session) {
    return sendJson(res, 401, {
      success: false,
      error: "AUTH_SESSION_INVALID_OR_EXPIRED"
    });
  }

  const state = await refreshBrowserState();

  const statusCode =
    state.status === "ready" ? 200 :
    state.status === "error" || state.status === "closed" ? 503 :
    202;

  return sendJson(res, statusCode, {
    success: state.status === "ready",
    ready: state.status === "ready",
    status: state.status,
    reason: state.reason,
    browser: state,
    expiresAt: session.expiresAt,
    remainingSeconds: session.remainingSeconds
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(
    req.url,
    `http://${req.headers.host || HOST}`
  );

  console.log(
    `[${new Date().toISOString()}] ${req.method} ${url.pathname}`
  );

  try {
    if (req.method === "GET" && url.pathname === "/health") {
      return sendJson(res, 200, {
        status: "ok",
        service: "ficbook-api",
        browser: getBrowserState(),
        timestamp: new Date().toISOString()
      });
    }

    if (
      req.method === "GET" &&
      url.pathname === "/api/v1/auth/status"
    ) {
      return await handleBrowserAuthStatus(req, res);
    }

    if (
      req.method === "GET" &&
      url.pathname === "/api/v1/auth/session-status"
    ) {
      return await handleWorkflowAuthStatus(url, res);
    }

    const authMatch = url.pathname.match(
      /^\/auth\/session\/([A-Za-z0-9_-]+)$/
    );

    if (req.method === "GET" && authMatch) {
      const token = authMatch[1];

      if (!validateAuthSession(token)) {
        return sendJson(res, 404, {
          success: false,
          error: "AUTH_SESSION_INVALID_OR_EXPIRED"
        });
      }

      return sendAuthPage(res, token);
    }

    if (url.pathname === "/api/v1/debug/chapter") {
      if (req.method !== "GET") {
        return sendJson(res, 405, {
          success: false,
          error: "METHOD_NOT_ALLOWED"
        });
      }

      if (process.env.FICBOOK_ENABLE_DEBUG_ENDPOINT !== "true") {
        return sendJson(res, 404, {
          success: false,
          error: "NOT_FOUND"
        });
      }

      const authToken = getCookie(req, "ficbook_auth");

      if (!validateAuthSession(authToken)) {
        return sendJson(res, 401, {
          success: false,
          error: "AUTH_SESSION_REQUIRED"
        });
      }

      const chapterPath = url.searchParams.get("path");

      if (!chapterPath) {
        return sendJson(res, 400, {
          success: false,
          error: "CHAPTER_PATH_REQUIRED"
        });
      }

      const inspection = await inspectCurrentChapter(chapterPath);

      return sendJson(res, 200, {
        success: true,
        inspection
      });
    }
    if (url.pathname === "/api/v1/fanfics/random") {
      if (req.method !== "GET") {
        return sendJson(res, 405, {
          success: false,
          error: "METHOD_NOT_ALLOWED"
        });
      }

      return await handleRandomFicMetadata(res, sendJson);
    }

    const ficMatch = url.pathname.match(
      /^\/api\/v1\/fanfics\/([^/]+)$/
    );

    if (ficMatch) {
      if (req.method !== "GET") {
        return sendJson(res, 405, {
          success: false,
          error: "METHOD_NOT_ALLOWED"
        });
      }

      return await handleFicById(
        res,
        sendJson,
        ficMatch[1]
      );
    }

    return sendJson(res, 404, {
      success: false,
      error: "NOT_FOUND"
    });

  } catch (error) {
    console.error("[API ERROR]", error);

    if (!res.headersSent) {
      return sendJson(res, 500, {
        success: false,
        error: "INTERNAL_SERVER_ERROR",
        message: error.message
      });
    }

    res.end();
  }
});

let shuttingDown = false;

function shutdown() {
  if (shuttingDown) return;

  shuttingDown = true;
  console.log("[API] Shutting down...");

  const forceTimer = setTimeout(() => process.exit(1), 50000);
  forceTimer.unref();

  // Stop accepting requests and abort in-flight HTTP connections so a
  // long Ficbook request cannot prevent Chrome from closing its profile.
  server.close();
  server.closeAllConnections();

  closeBrowser()
    .catch(error => {
      console.error("[BROWSER SHUTDOWN ERROR]", error);
    })
    .finally(() => {
      process.exit(0);
    });
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

server.listen(PORT, HOST, () => {
  console.log(`Ficbook API listening on ${HOST}:${PORT}`);

  startBrowser().catch(() => {
    console.error("[BROWSER] Startup failed. API remains available.");
  });
});