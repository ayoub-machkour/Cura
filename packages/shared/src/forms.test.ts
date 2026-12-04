import { describe, expect, it } from "vitest";
import { z } from "zod";
import { maxLengthOf, stripEmpty } from "./forms";
import { LIMITS } from "./constraints";
import {
  CreateAppointmentTypeRequest,
  UpdateAppointmentTypeRequest,
} from "./schemas/appointment-types";
import { CreatePatientRequest } from "./schemas/patients";

describe("stripEmpty", () => {
  it("transforme les chaînes vides en absence, en profondeur, sans toucher au reste", () => {
    expect(
      stripEmpty({
        a: "",
        b: "x",
        c: { d: "" },
        e: ["", "y"],
        f: null,
        g: 0,
        h: false,
      }),
    ).toEqual({
      a: undefined,
      b: "x",
      c: { d: undefined },
      e: [undefined, "y"],
      f: null,
      g: 0,
      h: false,
    });
  });
});

describe("maxLengthOf", () => {
  it("lit la longueur maximale dans les schémas partagés (pipe, facultatif, partiel, imbriqué)", () => {
    expect(maxLengthOf(CreateAppointmentTypeRequest, "label")).toBe(
      LIMITS.appointmentTypeLabel.max,
    );
    expect(maxLengthOf(UpdateAppointmentTypeRequest, "label")).toBe(
      LIMITS.appointmentTypeLabel.max,
    );
    expect(maxLengthOf(CreatePatientRequest, "firstName")).toBe(
      LIMITS.personName.max,
    );
    const nested = z.object({
      a: z.object({ b: z.string().max(7).optional() }),
    });
    expect(maxLengthOf(nested, "a.b")).toBe(7);
  });

  it("undefined pour un champ non texte, sans borne ou inconnu", () => {
    expect(
      maxLengthOf(CreateAppointmentTypeRequest, "durationMinutes"),
    ).toBeUndefined();
    expect(maxLengthOf(z.object({ x: z.string() }), "x")).toBeUndefined();
    expect(
      maxLengthOf(CreateAppointmentTypeRequest, "inconnu"),
    ).toBeUndefined();
    expect(maxLengthOf(undefined, "label")).toBeUndefined();
  });
});
