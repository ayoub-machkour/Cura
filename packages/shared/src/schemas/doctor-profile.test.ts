import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import { UpdateDoctorProfileRequest } from "./doctor-profile";

const valid: z.input<typeof UpdateDoctorProfileRequest> = {
  bio: "Médecin généraliste, suivi des enfants et des maladies chroniques.",
  languages: ["ar", "fr"],
  insurances: ["cnops"],
  credentials: [
    {
      kind: "diploma",
      title: "Doctorat en médecine",
      institution: "Faculté de médecine de Rabat",
      startYear: 2008,
      endYear: null,
    },
    {
      kind: "experience",
      title: "Médecin urgentiste",
      institution: "CHU Ibn Rochd",
      startYear: 2009,
      endYear: 2014,
    },
  ],
  cabinet: {
    address: "12 boulevard Zerktouni",
    city: "Aït Melloul",
    accessInfo: "3e étage, porte de gauche",
    phone: "+212522123456",
    location: { latitude: 33.573109, longitude: -7.589843 },
  },
};

type Body = typeof valid;
const errors = (change: (b: Body) => void) => {
  const body = structuredClone(valid);
  change(body);
  const r = UpdateDoctorProfileRequest.safeParse(body);
  return r.success ? [] : r.error.issues.map((i) => i.message);
};
const experience = (b: Body) => b.credentials[1]!;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-05T10:00:00Z"));
});
afterEach(() => vi.useRealTimers());

describe("profil du médecin : validations", () => {
  it("un profil complet et réaliste est accepté", () => {
    expect(errors(() => {})).toEqual([]);
  });

  it("années : jamais dans le futur, jamais avant 1950", () => {
    expect(
      errors((b) => {
        experience(b).startYear = 2080;
        experience(b).endYear = 2099;
      }),
    ).toEqual([
      "Année dans le futur (2026 au plus tard)",
      "Année dans le futur (2026 au plus tard)",
    ]);
    expect(errors((b) => (experience(b).endYear = 9999))).toEqual([
      "Année dans le futur (2026 au plus tard)",
    ]);
    expect(errors((b) => (b.credentials[0]!.startYear = 1111))).toEqual([
      "Année trop ancienne (1950 au plus tôt)",
    ]);
    // L'année en cours est acceptée.
    expect(errors((b) => (experience(b).endYear = 2026))).toEqual([]);
  });

  it("expérience : début obligatoire, fin après le début ; diplôme : une seule année", () => {
    expect(errors((b) => (experience(b).startYear = null))).toEqual([
      "Indiquez l’année de début",
    ]);
    expect(errors((b) => (experience(b).endYear = 2001))).toEqual([
      "L’année de fin précède l’année de début",
    ]);
    expect(errors((b) => (b.credentials[0]!.endYear = 2010))).toEqual([
      "Un diplôme n’a qu’une année d’obtention",
    ]);
  });

  it("textes : de vrais mots, sans répétition ni lien", () => {
    expect(errors((b) => (experience(b).title = "1234"))).toEqual([
      "Écrivez un texte (des lettres)",
    ]);
    expect(errors((b) => (experience(b).title = "!!!!"))).toEqual([
      "Écrivez un texte (des lettres)",
    ]);
    expect(errors((b) => (b.bio = "Excellent médecin aaaaaaa"))).toEqual([
      "Caractère répété trop de fois",
    ]);
    expect(errors((b) => (b.bio = "Voir www.mon-cabinet.ma"))).toEqual([
      "Pas de lien ni d’adresse email",
    ]);
    expect(
      errors((b) => (b.cabinet.accessInfo = "Écrire à contact@cabinet.ma")),
    ).toEqual(["Pas de lien ni d’adresse email"]);
    // Arabe accepté.
    expect(errors((b) => (b.bio = "طبيب عام، تتبع الأطفال"))).toEqual([]);
  });

  it("ville : lettres uniquement ; adresse : au moins des lettres", () => {
    expect(errors((b) => (b.cabinet.city = "75000"))).toEqual([
      "Écrivez un texte (des lettres)",
    ]);
    expect(errors((b) => (b.cabinet.city = "Casa 2"))).toEqual([
      "Nom de ville : lettres uniquement",
    ]);
    expect(errors((b) => (b.cabinet.city = "الدار البيضاء"))).toEqual([]);
    expect(errors((b) => (b.cabinet.address = "123456"))).toEqual([
      "Écrivez un texte (des lettres)",
    ]);
  });
});
