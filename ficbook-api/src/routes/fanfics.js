import { pickRandomFic } from "../ficbook.js";
import { refreshBrowserState } from "../browser.js";
import { createAuthSession } from "../auth-sessions.js";

function sendInteractionRequired(res, sendJson, browser) {
  const auth = createAuthSession();

  console.log(
    `[AUTH] Manual intervention required: ${browser.reason}`
  );

  return sendJson(res, 409, {
    success: false,
    code: "FICBOOK_INTERACTION_REQUIRED",
    message: "Требуется ручная проверка Ficbook",
    reason: browser.reason,
    auth
  });
}

export async function handleRandomFic(res, sendJson) {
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

  try {
    const fic = await pickRandomFic();

    if (!fic.isComplete) {
      return sendJson(res, 502, {
        success: false,
        code: "INCOMPLETE_FIC",
        message: "Произведение загружено не полностью"
      });
    }

    return sendJson(res, 200, {
      success: true,
      fic
    });

  } catch (error) {
    console.error("[FICBOOK ERROR]", error);

    const currentBrowser = await refreshBrowserState();

    if (currentBrowser.status === "manual_intervention_required") {
      return sendInteractionRequired(
        res,
        sendJson,
        currentBrowser
      );
    }

    if (error.code === "PICK_IN_PROGRESS") {
      return sendJson(res, 409, {
        success: false,
        code: error.code,
        message: error.message
      });
    }

    return sendJson(res, 502, {
      success: false,
      code: error.code || "FICBOOK_ERROR",
      message: error.message
    });
  }
}