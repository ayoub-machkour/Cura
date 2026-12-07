import { describe, expect, it } from "vitest";
import type { AppointmentEventData } from "../schemas/realtime";
import { deriveNotification } from "./notification-rules";

const base: AppointmentEventData = {
  id: "c0000000-0000-4000-8000-000000000001",
  doctorId: "11111111-1111-4111-8111-111111111111",
  patientId: "bbbbbbbb-0000-4000-8000-000000000001",
  appointmentTypeId: "33333333-3333-4333-8333-333333333333",
  slotId: "a0000000-0000-4000-8000-000000000001",
  startsAt: "2030-06-20T09:30:00.000Z",
  endsAt: "2030-06-20T10:00:00.000Z",
  status: "scheduled",
  source: "mobile",
  version: 1,
} as AppointmentEventData;
const ev = (patch: Partial<AppointmentEventData>) =>
  ({ ...base, ...patch }) as AppointmentEventData;

describe("deriveNotification : qui est prévenu de quoi", () => {
  it.each([
    [
      "appointment.booked",
      ev({ actor: "patient" }),
      { audience: "cabinet", kind: "booked_online" },
    ],
    [
      "appointment.cancelled",
      ev({ actor: "patient", status: "cancelled" }),
      { audience: "cabinet", kind: "cancelled_by_patient" },
    ],
    [
      "appointment.status_changed",
      ev({ actor: "patient", status: "confirmed" }),
      { audience: "cabinet", kind: "confirmed_by_patient" },
    ],
    [
      "appointment.booked",
      ev({ actor: "cabinet" }),
      { audience: "patient", kind: "booked_by_cabinet" },
    ],
    [
      "appointment.booked",
      ev({
        actor: "cabinet",
        followUpOfId: "c0000000-0000-4000-8000-000000000009",
      }),
      { audience: "patient", kind: "follow_up_scheduled" },
    ],
    [
      "appointment.cancelled",
      ev({ actor: "cabinet", status: "cancelled" }),
      { audience: "patient", kind: "cancelled_by_cabinet" },
    ],
    [
      "appointment.status_changed",
      ev({ actor: "cabinet", status: "confirmed" }),
      { audience: "patient", kind: "confirmed_by_cabinet" },
    ],
  ] as const)("%s → %o", (type, data, expected) => {
    expect(deriveNotification(type, data)).toEqual(expected);
  });

  it("rien à signaler : patient venu sans rendez-vous, étapes de la visite, acteur inconnu", () => {
    expect(
      deriveNotification(
        "appointment.booked",
        ev({ actor: "cabinet", slotId: null }),
      ),
    ).toBeNull();
    expect(
      deriveNotification(
        "appointment.status_changed",
        ev({ actor: "cabinet", status: "checked_in" }),
      ),
    ).toBeNull();
    expect(
      deriveNotification(
        "appointment.status_changed",
        ev({ actor: "patient", status: "checked_in" }),
      ),
    ).toBeNull();
    expect(deriveNotification("appointment.booked", ev({}))).toBeNull();
  });

  it("déplacement : « déplacé » à l'autre partie, jamais « annulé » pour l'ancien", () => {
    const from = "00000000-0000-4000-8000-000000000009";
    expect(
      deriveNotification(
        "appointment.booked",
        ev({ actor: "patient", rescheduledFromId: from }),
      ),
    ).toEqual({ audience: "cabinet", kind: "rescheduled_by_patient" });
    expect(
      deriveNotification(
        "appointment.booked",
        ev({ actor: "cabinet", rescheduledFromId: from }),
      ),
    ).toEqual({ audience: "patient", kind: "rescheduled_by_cabinet" });
    expect(
      deriveNotification(
        "appointment.cancelled",
        ev({ actor: "cabinet", rescheduledToId: from }),
      ),
    ).toBeNull();
  });
});
