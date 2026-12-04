import { describe, expect, it } from "vitest";
import {
  bodyMassIndex,
  CreateMeasurementRequest,
  formatHealthDate,
  HealthEntryRequest,
} from "./health";

const ok = (v: unknown) => HealthEntryRequest.safeParse(v).success;

describe("élément du profil santé", () => {
  it("antécédent médical : état obligatoire ; date facultative (année, ou mois et année)", () => {
    expect(
      ok({
        kind: "condition",
        label: "Diabète de type 2",
        status: "active",
        year: 2019,
        month: 3,
      }),
    ).toBe(true);
    expect(
      ok({ kind: "condition", label: "Asthme", status: "remission" }),
    ).toBe(true);
    expect(ok({ kind: "condition", label: "Asthme" })).toBe(false);
  });

  it("antécédent familial : membre de la famille obligatoire, et seulement là", () => {
    expect(
      ok({
        kind: "family_history",
        label: "Cancer du sein",
        relative: "mother",
      }),
    ).toBe(true);
    expect(ok({ kind: "family_history", label: "Cancer du sein" })).toBe(false);
    expect(
      ok({ kind: "allergy", label: "Pénicilline", relative: "mother" }),
    ).toBe(false);
    expect(ok({ kind: "vaccine", label: "Tétanos", status: "active" })).toBe(
      false,
    );
  });

  it("dates : mois sans année refusé, jamais dans le futur, bornes", () => {
    expect(ok({ kind: "surgery", label: "Appendicectomie", month: 4 })).toBe(
      false,
    );
    expect(
      ok({
        kind: "surgery",
        label: "Appendicectomie",
        year: new Date().getUTCFullYear() + 1,
      }),
    ).toBe(false);
    expect(ok({ kind: "surgery", label: "Appendicectomie", year: 1899 })).toBe(
      false,
    );
    expect(
      ok({ kind: "surgery", label: "Appendicectomie", year: 2001, month: 13 }),
    ).toBe(false);
  });

  it("libellé : obligatoire, 120 caractères au plus, sans balise ; précision vide = absente", () => {
    expect(ok({ kind: "allergy", label: "   " })).toBe(false);
    expect(ok({ kind: "allergy", label: "<b>x</b>" })).toBe(false);
    expect(ok({ kind: "allergy", label: "x".repeat(121) })).toBe(false);
    expect(
      HealthEntryRequest.parse({
        kind: "medication",
        label: "  Metformine ",
        detail: "",
      }),
    ).toMatchObject({ label: "Metformine", detail: null });
  });
});

describe("mesures", () => {
  const m = (v: object) =>
    CreateMeasurementRequest.safeParse({ measuredOn: "2030-01-01", ...v });
  it("taille et/ou poids, une décimale au plus, bornes physiologiques, pas dans le futur", () => {
    expect(
      CreateMeasurementRequest.safeParse({
        measuredOn: "2024-05-01",
        heightCm: 175.5,
        weightKg: 72.3,
      }).success,
    ).toBe(true);
    expect(
      CreateMeasurementRequest.safeParse({
        measuredOn: "2024-05-01",
        weightKg: 3.4,
      }).success,
    ).toBe(true);
    expect(
      CreateMeasurementRequest.safeParse({ measuredOn: "2024-05-01" }).success,
    ).toBe(false);
    expect(
      CreateMeasurementRequest.safeParse({
        measuredOn: "2024-05-01",
        weightKg: 72.35,
      }).success,
    ).toBe(false);
    expect(
      CreateMeasurementRequest.safeParse({
        measuredOn: "2024-05-01",
        heightCm: 300,
      }).success,
    ).toBe(false);
    expect(m({ weightKg: 70 }).success).toBe(false); // 2030 : futur
  });

  it("IMC et date lisible", () => {
    expect(bodyMassIndex(175, 70)).toBe(22.9);
    expect(bodyMassIndex(null, 70)).toBeNull();
    expect(formatHealthDate(2019, 3)).toBe("mars 2019");
    expect(formatHealthDate(2019, null)).toBe("2019");
    expect(formatHealthDate(null, null)).toBeNull();
  });
});
