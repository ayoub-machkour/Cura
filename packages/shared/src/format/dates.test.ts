import { describe, expect, it } from "vitest";
import { BirthDate } from "../primitives";
import {
  addDays,
  ageFrom,
  durationSince,
  formatBirthDate,
  formatPrice,
  formatTime,
  frDateToIso,
  localDate,
  maskDateInput,
  startOfLocalDay,
} from "./dates";

describe("dates dans le fuseau du cabinet", () => {
  it("heure affichée dans le fuseau du médecin, pas celui du poste", () => {
    // Fuseaux aux règles stables : celles du Maroc évoluent et viennent de la base tz du système.
    expect(formatTime("2030-01-20T09:00:00Z", "Asia/Tokyo")).toBe("18:00");
    expect(formatTime("2030-07-20T09:00:00Z", "Europe/Paris")).toBe("11:00");
    expect(formatTime("2030-01-20T09:00:00Z", "America/New_York")).toBe(
      "04:00",
    );
  });

  it("date locale : 23 h 30 UTC est déjà « demain » à Paris", () => {
    expect(localDate(new Date("2030-01-19T23:30:00Z"), "Europe/Paris")).toBe(
      "2030-01-20",
    );
    expect(localDate(new Date("2030-01-19T23:30:00Z"), "UTC")).toBe(
      "2030-01-19",
    );
  });

  it("minuit local, y compris le jour du changement d’heure", () => {
    expect(startOfLocalDay("2030-01-20", "Asia/Tokyo").toISOString()).toBe(
      "2030-01-19T15:00:00.000Z",
    );
    expect(startOfLocalDay("2030-03-31", "Europe/Paris").toISOString()).toBe(
      "2030-03-30T23:00:00.000Z",
    );
    expect(startOfLocalDay("2030-04-01", "Europe/Paris").toISOString()).toBe(
      "2030-03-31T22:00:00.000Z",
    );
    expect(startOfLocalDay("2030-01-20", "UTC").toISOString()).toBe(
      "2030-01-20T00:00:00.000Z",
    );
  });

  it("addDays traverse les mois et les années", () => {
    expect(addDays("2030-01-31", 1)).toBe("2030-02-01");
    expect(addDays("2030-12-31", 1)).toBe("2031-01-01");
    expect(addDays("2030-03-01", -1)).toBe("2030-02-28");
  });
});

describe("affichages", () => {
  it("âge exact, anniversaire inclus", () => {
    expect(ageFrom("1990-04-12", new Date(2030, 3, 11))).toBe(39);
    expect(ageFrom("1990-04-12", new Date(2030, 3, 12))).toBe(40);
  });

  it("durée d’attente lisible", () => {
    const now = new Date("2030-01-20T10:00:00Z");
    expect(durationSince("2030-01-20T09:55:00Z", now)).toBe("5 min");
    expect(durationSince("2030-01-20T08:40:00Z", now)).toBe("1 h 20");
    expect(durationSince("2030-01-20T08:00:00Z", now)).toBe("2 h");
    expect(durationSince("2030-01-20T10:05:00Z", now)).toBe("0 min");
  });

  it("date de naissance et prix", () => {
    expect(formatBirthDate("1990-04-12")).toBe("12/04/1990");
    expect(formatPrice(25000)).toMatch(/^250,00\sMAD$/);
  });
});

describe("saisie d’une date (JJ/MM/AAAA)", () => {
  it.each([
    ["12/04/1990", "1990-04-12"],
    ["1/4/1990", "1990-04-01"],
    ["12-04-1990", "1990-04-12"],
    [" 12.04.1990 ", "1990-04-12"],
    ["29/02/2024", "2024-02-29"],
  ])("« %s » → %s", (input, iso) => {
    expect(frDateToIso(input)).toBe(iso);
  });

  it("date impossible ou incomplète : renvoyée telle quelle (le schéma partagé la refusera)", () => {
    expect(frDateToIso("31/02/1990")).toBe("31/02/1990");
    expect(frDateToIso("29/02/2023")).toBe("29/02/2023");
    expect(frDateToIso("12/04")).toBe("12/04");
    expect(BirthDate.safeParse(frDateToIso("31/02/1990")).success).toBe(false);
  });
});

describe("masque de saisie de date", () => {
  it.each([
    ["3", "3"],
    ["30", "30"],
    ["300", "30/0"],
    ["3003", "30/03"],
    ["30032", "30/03/2"],
    ["30032002", "30/03/2002"],
    ["300320021", "30/03/2002"], // pas plus de 8 chiffres
    ["30/03/2002", "30/03/2002"], // déjà formatée (collage)
    ["30-03-2002", "30/03/2002"],
    ["", ""],
  ])("« %s » → « %s »", (input, shown) => {
    expect(maskDateInput(input)).toBe(shown);
  });

  it("saisie complète masquée puis convertie : acceptée par le schéma partagé", () => {
    expect(
      BirthDate.safeParse(frDateToIso(maskDateInput("30032002"))).success,
    ).toBe(true);
  });
});
