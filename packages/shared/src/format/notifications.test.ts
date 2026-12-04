import { describe, expect, it } from "vitest";
import { NOTIFICATION_KINDS } from "../constraints";
import {
  describeNotification,
  formatTimeAgo,
  unreadBadge,
} from "./notifications";

const AT = "2030-06-20T09:30:00.000Z";

describe("describeNotification", () => {
  it("cabinet : nom du patient, date, soin", () => {
    expect(
      describeNotification(
        { kind: "booked_online", startsAt: AT },
        { who: "Amina El Amrani", tz: "UTC", service: "Consultation" },
      ),
    ).toEqual({
      title: "Nouveau rendez-vous en ligne",
      body: "Amina El Amrani · jeudi 20 juin 2030 à 09:30 · Consultation",
    });
  });

  it("patient : pour qui, et avec quel médecin", () => {
    expect(
      describeNotification(
        { kind: "follow_up_scheduled", startsAt: AT },
        { who: "Yasmine", tz: "UTC", doctor: "Dr Benali" },
      ),
    ).toEqual({
      title: "Rendez-vous de contrôle fixé par le médecin",
      body: "Pour Yasmine · jeudi 20 juin 2030 à 09:30 · Dr Benali",
    });
  });

  it("chaque type a un titre, sans tiret cadratin", () => {
    for (const kind of NOTIFICATION_KINDS) {
      const { title, body } = describeNotification(
        { kind, startsAt: null },
        { who: "Amina", tz: "UTC" },
      );
      expect(title.length).toBeGreaterThan(5);
      expect(`${title}${body}`).not.toContain("\u2014");
    }
  });
});

describe("formatTimeAgo", () => {
  const now = new Date("2030-06-20T18:00:00.000Z");
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
  it.each([
    [ago(20_000), "à l’instant"],
    [ago(5 * 60_000), "il y a 5 min"],
    [ago(59 * 60_000), "il y a 59 min"],
    [ago(3 * 3_600_000 + 60_000), "il y a 3 h"],
    ["2030-06-20T08:15:00.000Z", "aujourd’hui à 08:15"],
    ["2030-06-19T14:05:00.000Z", "hier à 14:05"],
    ["2030-06-12T14:05:00.000Z", "12/06/2030 à 14:05"],
  ])("%s → %s", (iso, expected) => {
    expect(formatTimeAgo(iso, "UTC", now)).toBe(expected);
  });
});

it("unreadBadge : 99+ au-delà de 99", () => {
  expect([1, 99, 100, 150].map(unreadBadge)).toEqual(["1", "99", "99+", "99+"]);
});
