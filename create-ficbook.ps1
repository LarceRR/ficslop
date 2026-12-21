
param(
    [string]$Root = "C:\n8n",
    [switch]$Overwrite
)

$ErrorActionPreference = "Stop"

$ApiDir = Join-Path $Root "ficbook-api"

# Создание директорий
$Directories = @(
    $ApiDir,
    (Join-Path $ApiDir "src"),
    (Join-Path $ApiDir "src\routes"),
    (Join-Path $ApiDir ".ficbook-profile")
)

foreach ($Directory in $Directories) {
    New-Item -ItemType Directory -Path $Directory -Force | Out-Null
}

function Write-ProjectFile {
    param(
        [string]$Path,
        [string]$Content
    )

    if ((Test-Path $Path) -and -not $Overwrite) {
        Write-Host "[SKIP] Уже существует: $Path" -ForegroundColor Yellow
        return
    }

    $Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($Path, $Content, $Utf8NoBom)

    Write-Host "[CREATED] $Path" -ForegroundColor Green
}

# package.json
Write-ProjectFile (Join-Path $ApiDir "package.json") @'
{
  "name": "ficbook-api",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "start": "node src/server.js",
    "dev": "node --watch src/server.js"
  }
}
'@

# Dockerfile
Write-ProjectFile (Join-Path $ApiDir "Dockerfile") @'
FROM node:22-bookworm-slim

WORKDIR /app

COPY package*.json ./

RUN npm ci

COPY src ./src

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000

EXPOSE 3000

CMD ["npm", "start"]
'@

# server.js
Write-ProjectFile (Join-Path $ApiDir "src\server.js") @'
import http from "node:http";
import { handleRandomFic } from "./routes/fanfics.js";

const HOST = process.env.HOST || "0.0.0.0";
const PORT = Number(process.env.PORT || 3000);

function sendJson(res, statusCode, data) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8"
  });

  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || HOST}`);

  console.log(`[${new Date().toISOString()}] ${req.method} ${url.pathname}`);

  if (req.method === "GET" && url.pathname === "/health") {
    return sendJson(res, 200, {
      status: "ok",
      service: "ficbook-api",
      timestamp: new Date().toISOString()
    });
  }

  if (url.pathname === "/api/v1/fanfics/random") {
    if (req.method !== "GET") {
      return sendJson(res, 405, {
        success: false,
        error: "METHOD_NOT_ALLOWED"
      });
    }

    return handleRandomFic(res, sendJson);
  }

  return sendJson(res, 404, {
    success: false,
    error: "NOT_FOUND"
  });
});

server.listen(PORT, HOST, () => {
  console.log(`Ficbook API listening on ${HOST}:${PORT}`);
});

function shutdown() {
  console.log("Shutting down Ficbook API...");

  server.close(() => {
    process.exit(0);
  });

  setTimeout(() => process.exit(1), 10000).unref();
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
'@

# ficbook.js
Write-ProjectFile (Join-Path $ApiDir "src\ficbook.js") @'
/**
 * Здесь будет адаптирована существующая логика Ficbook.
 *
 * Основная задача:
 * 1. Открыть Ficbook.
 * 2. Выбрать случайное произведение через randomFic().
 * 3. Определить количество глав.
 * 4. Последовательно загрузить все главы.
 * 5. Собрать полный текст произведения.
 * 6. Вернуть метаданные и полный текст.
 */

export async function pickRandomFic() {
  const error = new Error(
    "Ficbook random picker has not been implemented yet"
  );

  error.code = "NOT_IMPLEMENTED";
  throw error;
}
'@

# fanfics.js
Write-ProjectFile (Join-Path $ApiDir "src\routes\fanfics.js") @'
import { pickRandomFic } from "../ficbook.js";

export async function handleRandomFic(res, sendJson) {
  try {
    const fic = await pickRandomFic();

    return sendJson(res, 200, {
      success: true,
      fic
    });
  } catch (error) {
    console.error("[FICBOOK ERROR]", error);

    return sendJson(
      res,
      error.code === "NOT_IMPLEMENTED" ? 501 : 502,
      {
        success: false,
        error: error.code || "FICBOOK_ERROR",
        message: error.message
      }
    );
  }
}
'@

# Генерация package-lock.json
Write-Host "`nПроверка npm и подготовка зависимостей..." -ForegroundColor Cyan

if (Get-Command npm -ErrorAction SilentlyContinue) {
    Push-Location $ApiDir

    try {
        & npm install --package-lock-only patchright

        if ($LASTEXITCODE -ne 0) {
            Write-Warning "Не удалось сформировать package-lock.json."
        }
        else {
            Write-Host "[OK] Patchright добавлен, package-lock.json создан." -ForegroundColor Green
        }
    }
    finally {
        Pop-Location
    }
}
else {
    Write-Warning "npm не найден. Установи Node.js и выполни npm install patchright внутри ficbook-api."
}

Write-Host "`n========================================" -ForegroundColor Cyan
Write-Host "Структура Ficbook API подготовлена!" -ForegroundColor Green
Write-Host "========================================"

Get-ChildItem $ApiDir -Recurse |
    Select-Object FullName
