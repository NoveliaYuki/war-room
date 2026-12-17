/**
 * @fileoverview Unit tests for translating the messages the server returns.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Imports a fresh message module with the given interface language saved.
 * @param {string} language - Language code to save before importing.
 * @returns {Promise<typeof import("../../public/js/utils/serverMessages.js")>} The freshly loaded module.
 */
async function loadMessages(language) {
  vi.resetModules();
  window.localStorage.clear();
  window.localStorage.setItem("war-room.language", language);
  return import("../../public/js/utils/serverMessages.js");
}

afterEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe("server messages", () => {
  it("translates known messages into the selected language", async () => {
    const { serverMessage } = await loadMessages("es");
    expect(serverMessage("Stage not found", "fallback")).toBe("Esta fase ya no existe.");
    expect(
      serverMessage("Technology is assigned to one or more processes; remove its assignments first", "fallback"),
    ).toBe("Esta tecnología se usa en uno o más procesos. Quítala de ellos primero.");
    expect(serverMessage("That site answered with status 503.", "fallback")).toBe(
      "Ese sitio ha respondido con el estado 503.",
    );
    expect(serverMessage("This posting's closing date has passed.", "fallback")).toBe(
      "La fecha de cierre de esta oferta ya ha pasado.",
    );
  });

  it("translates invalid-field details, with a general message for unlisted ones", async () => {
    const { serverMessage } = await loadMessages("ca");
    expect(
      serverMessage("request contains an invalid field value: technology name or alias already exists", "fallback"),
    ).toBe("Ja existeix una tecnologia amb aquest nom o àlies.");
    expect(serverMessage("request contains an invalid field value: applied_date must use YYYY-MM-DD", "fallback")).toBe(
      "Introdueix una data vàlida.",
    );
    expect(serverMessage('request contains an invalid field value: invalid status "x"', "fallback")).toBe(
      "Un dels valors no és vàlid. Revisa el formulari i torna-ho a provar.",
    );
  });

  it("translates the input limit details the server names with a field and its limit", async () => {
    const prefix = "request contains an invalid field value: ";
    const details = {
      "text is too long (company_name, at most 200 characters)":
        "Un campo de texto es demasiado largo. Acórtalo e inténtalo de nuevo.",
      "text contains characters that are not allowed (description)":
        "Un campo de texto contiene caracteres no permitidos.",
      "link must start with http:// or https:// (job_post_url)":
        "Introduce una dirección web que empiece por http:// o https://.",
      "company domain must be a plain hostname (company_domain)":
        "Introduce el dominio de la empresa como un nombre de host, como example.com.",
      "identifier is not valid (id)":
        "La referencia de este elemento no es válida. Recarga la página e inténtalo de nuevo.",
      "too many items (technology_ids, at most 200 items)": "Una lista tiene demasiados elementos.",
      "number is out of range (salary_min, at most 1000000000000 units)":
        "Un número está fuera del intervalo permitido.",
    };
    const { serverMessage } = await loadMessages("es");
    for (const [detail, expected] of Object.entries(details)) {
      expect(serverMessage(prefix + detail, "fallback"), detail).toBe(expected);
    }
  });

  it("translates the upload refusals in every language", async () => {
    const refusals = [
      "file name must be 255 bytes or fewer and contain no control characters",
      "CV must be a PDF file",
      "program and script files cannot be attached",
    ];
    for (const language of ["en", "es", "ca"]) {
      const { serverMessage } = await loadMessages(language);
      const shown = refusals.map((message) => serverMessage(message, "fallback"));
      expect(new Set(shown).size, language).toBe(refusals.length);
      expect(shown, language).not.toContain("fallback");
      expect(shown.join(" "), language).not.toMatch(/[a-z]+_[a-z]+/);
    }
  });

  it("shows the fallback for unknown messages outside English", async () => {
    const { serverMessage } = await loadMessages("es");
    expect(serverMessage("Some new server message", "No se ha podido guardar")).toBe("No se ha podido guardar");
    expect(serverMessage("", "No se ha podido guardar")).toBe("No se ha podido guardar");
    expect(serverMessage(undefined, "No se ha podido guardar")).toBe("No se ha podido guardar");
  });

  it("keeps unknown English messages as sent", async () => {
    const { serverMessage } = await loadMessages("en");
    expect(serverMessage("Some new server message", "Failed to save")).toBe("Some new server message");
    expect(serverMessage("sign in required", "Failed to save")).toBe("Sign in to continue.");
  });
});
