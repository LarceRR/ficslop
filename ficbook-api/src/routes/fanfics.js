import {
  pickRandomFicMetadata,
  getFicById
} from "../ficbook.js";

import { refreshBrowserState } from "../browser.js";
import { createAuthSession } from "../auth-sessions.js";
import { normalizeFicId } from "../ficbook-routing.js";

function sendInteractionRequired(res, sendJson, browser) {
  const auth = createAuthSession();

  console.log(
    "[AUTH] Manual intervention required: " + browser.reason
  );

  return sendJson(res, 409, {
    success: false,
    code: "FICBOOK_INTERACTION_REQUIRED",
    message: "Требуется ручная проверка Ficbook",
    reason: browser.reason,
    auth
  });
}

async function handleFicbookOperation(res, sendJson, operation) {
  try {
    const browser = await refreshBrowserState();

    if (browser.status === "manual_intervention_required") {
      return sendInteractionRequired(res, sendJson, browser);
    }

    if (browser.status !== "ready") {
      return sendJson(res, 503, {
        success: false,
        code: "FICBOOK_BROWSER_UNAVAILABLE",
        message: "Браузер Ficbook пока недоступен",
        browser
      });
    }

    const fic = await operation();

    return sendJson(res, 200, {
      success: true,
      fic
    });
  } catch (error) {
    console.error("[FICBOOK ERROR]", error);

    const currentBrowser = await refreshBrowserState().catch(
      refreshError => {
        console.error("[BROWSER STATE ERROR]", refreshError);

        return {
          status: "error",
          error: refreshError.message
        };
      }
    );

    if (currentBrowser.status === "manual_intervention_required") {
      return sendInteractionRequired(
        res,
        sendJson,
        currentBrowser
      );
    }

    if (
      error.code === "FICBOOK_OPERATION_IN_PROGRESS" ||
      error.code === "PICK_IN_PROGRESS"
    ) {
      return sendJson(res, 409, {
        success: false,
        code: error.code,
        message: error.message
      });
    }

    if (error.code === "INVALID_FIC_ID") {
      return sendJson(res, 400, {
        success: false,
        code: error.code,
        message: error.message
      });
    }

    const unavailable =
      error.code === "FICBOOK_BROWSER_UNAVAILABLE" ||
      currentBrowser.status !== "ready";

    return sendJson(res, unavailable ? 503 : 502, {
      success: false,
      code: error.code || "FICBOOK_ERROR",
      message: error.message,
      ...(unavailable ? { browser: currentBrowser } : {})
    });
  }
}

export function handleRandomFicMetadata(res, sendJson) {
  return handleFicbookOperation(
    res,
    sendJson,
    () => pickRandomFicMetadata()
  );
}

export function handleFicById(res, sendJson, ficId) {
  if (!normalizeFicId(ficId)) {
    return sendJson(res, 400, {
      success: false,
      code: "INVALID_FIC_ID",
      message: "Некорректный идентификатор фанфика"
    });
  }

  return handleFicbookOperation(
    res,
    sendJson,
    () => getFicById(ficId)
  );
}
