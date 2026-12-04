import { describe, expect, it } from "vitest";
import { Password } from "./primitives";

describe("mot de passe", () => {
  it("12 caractères utiles minimum ; les espaces au milieu sont permis", () => {
    expect(Password.safeParse("mot-de-passe-solide").success).toBe(true);
    expect(Password.safeParse("phrase de passe ok").success).toBe(true);
  });

  it("refuse les espaces seuls et les espaces de bord qui gonflent la longueur", () => {
    expect(Password.safeParse(" ".repeat(12)).success).toBe(false);
    expect(Password.safeParse("   court   ").success).toBe(false);
    const r = Password.safeParse(" ".repeat(12));
    expect(r.error?.issues[0]?.message).toContain("sans compter les espaces");
  });
});

describe("date de naissance", () => {
  it("date impossible ou incomplète : message compréhensible, pas « date ISO invalide »", async () => {
    const { BirthDate } = await import("./primitives");
    for (const v of ["1990-02-31", "31/02/1990", "12/04"]) {
      expect(BirthDate.safeParse(v).error?.issues[0]?.message).toBe(
        "Date de naissance invalide",
      );
    }
    expect(BirthDate.safeParse("1990-04-12").success).toBe(true);
  });
});
