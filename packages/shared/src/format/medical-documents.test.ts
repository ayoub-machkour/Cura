import { describe, expect, it } from "vitest";
import {
  bornOn,
  patientDesignation,
  sickLeaveEndsOn,
  sickLeaveText,
} from "./medical-documents";

const AMINA = {
  firstName: "Amina",
  lastName: "Benali",
  birthDate: "1992-03-14",
  sex: "F" as const,
};

describe("textes des documents médicaux", () => {
  it("civilité et naissance selon le sexe, neutre s'il n'est pas connu", () => {
    expect(patientDesignation(AMINA)).toBe("Madame Amina Benali");
    expect(bornOn(AMINA)).toBe("née le 14/03/1992");
    expect(patientDesignation({ ...AMINA, sex: "M" })).toBe(
      "Monsieur Amina Benali",
    );
    expect(bornOn({ ...AMINA, sex: null })).toBe("né(e) le 14/03/1992");
    expect(patientDesignation({ ...AMINA, sex: null })).toBe("Amina Benali");
  });

  it("arrêt de travail : dernier jour inclus, fin de mois, sorties", () => {
    expect(sickLeaveEndsOn("2030-01-30", 3)).toBe("2030-02-01");
    expect(sickLeaveEndsOn("2030-01-30", 1)).toBe("2030-01-30");
    expect(
      sickLeaveText(
        { startsOn: "2030-01-30", days: 3, outings: "not_allowed" },
        AMINA,
        "Karim Benali",
      ),
    ).toEqual([
      "Je soussigné(e), Dr Karim Benali, certifie avoir examiné ce jour Madame Amina Benali, née le 14/03/1992, et que son état de santé nécessite un arrêt de travail de 3 jours, du 30/01/2030 au 01/02/2030 inclus, sauf complications.",
      "Sorties non autorisées.",
    ]);
    expect(
      sickLeaveText(
        { startsOn: "2030-01-30", days: 1, outings: "allowed" },
        AMINA,
        "K B",
      )[0],
    ).toContain("arrêt de travail de 1 jour, du 30/01/2030 au 30/01/2030");
  });
});
