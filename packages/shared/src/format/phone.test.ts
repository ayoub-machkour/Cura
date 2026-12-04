import { PhoneE164 } from "../primitives";
import { describe, expect, it } from "vitest";
import { formatPhone, normalizePhone } from "./phone";

describe("normalizePhone", () => {
  it.each([
    ["06 12 34 56 78", "+212612345678"],
    ["0612345678", "+212612345678"],
    ["07.12.34.56.78", "+212712345678"],
    ["05-22-12-34-56", "+212522123456"],
    ["+212 6 12 34 56 78", "+212612345678"],
    ["0033 6 12 34 56 78", "+33612345678"],
    ["+33 6 12 34 56 78", "+33612345678"],
    ["", ""],
  ])("%s → %s", (input, expected) => {
    expect(normalizePhone(input)).toBe(expected);
  });

  it("le résultat d’une saisie courante est accepté par le schéma partagé", () => {
    expect(PhoneE164.safeParse(normalizePhone("06 12 34 56 78")).success).toBe(
      true,
    );
  });

  it("numéro étranger : normalisé mais refusé (marocain uniquement pour le moment)", () => {
    expect(
      PhoneE164.safeParse(normalizePhone("+33 6 12 34 56 78")).success,
    ).toBe(false);
  });

  it("une saisie invalide reste invalide (aucune « correction » silencieuse)", () => {
    expect(PhoneE164.safeParse(normalizePhone("12ab")).success).toBe(false);
  });
});

describe("formatPhone", () => {
  it("groupe les chiffres d’un numéro marocain, laisse les autres intacts", () => {
    expect(formatPhone("+212612345678")).toBe("+212 6 12 34 56 78");
    expect(formatPhone("+33612345678")).toBe("+33612345678");
  });
});
