import { describe, expect, it } from "vitest";
import {
  formatVerificationCode,
  VerificationCodeParams,
} from "./schemas/medical-documents";

describe("code de vérification d'un document imprimé", () => {
  it("accepte le code recopié à la main (tirets, espaces, minuscules, O pour 0, I et L pour 1)", () => {
    expect(
      VerificationCodeParams.parse({ code: "abcd-efgh jkmn-pqoi" }).code,
    ).toBe("ABCDEFGHJKMNPQ01");
    expect(
      VerificationCodeParams.parse({ code: "LLLL0000ZZZZ9999" }).code,
    ).toBe("1111" + "0000ZZZZ9999");
  });

  it("refuse un code de mauvaise longueur ou avec une lettre absente de l'alphabet (U)", () => {
    expect(VerificationCodeParams.safeParse({ code: "ABCD" }).success).toBe(
      false,
    );
    expect(
      VerificationCodeParams.safeParse({ code: "UBCDEFGHJKMNPQRS" }).success,
    ).toBe(false);
  });

  it("s'imprime par groupes de quatre", () => {
    expect(formatVerificationCode("ABCDEFGHJKMNPQRS")).toBe(
      "ABCD-EFGH-JKMN-PQRS",
    );
  });
});
