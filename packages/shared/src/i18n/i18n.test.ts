import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  ACTIVITY_ACTIONS,
  DOCUMENT_CATEGORIES,
  HEALTH_ENTRY_KINDS,
  NOTIFICATION_KINDS,
} from "../constraints";
import {
  durationSince,
  formatDayLong,
  formatPrice,
  formatTime,
  localDate,
} from "../format/dates";
import { describeNotification, formatTimeAgo } from "../format/notifications";
import { Email } from "../primitives";
import { apiErrorText, validationText } from "./errors";
import { labelsFor } from "./labels";
import { setDisplayLocale } from "./locale";
import { zodDarija } from "./zod";

const AT = "2030-06-20T09:30:00.000Z";
const ARABIC = /[؀-ۿ]/;

afterEach(() => setDisplayLocale("fr"));

describe("darija", () => {
  it("dates en darija, chiffres latins, sans marques de direction", () => {
    setDisplayLocale("ar");
    expect(formatDayLong(AT, "UTC")).toBe("الخميس، 20 يونيو 2030");
    expect(formatTime(AT, "UTC")).toBe("09:30");
    expect(formatPrice(25000)).not.toMatch(/[‎‏]/);
    expect(durationSince("2030-06-20T08:10:00.000Z", new Date(AT))).toBe(
      "1 ساعة و 20",
    );
    // Les calculs ne dépendent jamais de la langue.
    expect(localDate(new Date(AT), "UTC")).toBe("2030-06-20");
  });

  it("notifications en darija", () => {
    setDisplayLocale("ar");
    expect(
      describeNotification(
        { kind: "follow_up_scheduled", startsAt: AT },
        { who: "Yasmine", tz: "UTC" },
      ),
    ).toEqual({
      title: "الطبيب حدد موعد ديال المراقبة",
      // Côté patient : ni nom ni mot en français dans la phrase arabe.
      body: "لواحد من العائلة ديالك · الخميس، 20 يونيو 2030 على 09:30",
    });
    // Côté cabinet : le nom reste, isolé pour garder l'ordre de lecture.
    expect(
      describeNotification(
        { kind: "booked_online", startsAt: null },
        { who: "Amina Amrani", tz: "UTC", service: "Consultation" },
      ).body,
    ).toBe("⁨Amina Amrani⁩ · ⁨Consultation⁩");
    expect(
      describeNotification(
        { kind: "booked_by_cabinet", startsAt: null },
        { who: "x", tz: "UTC", forSelf: true },
      ).body,
    ).toBe("ليك نتا");
    expect(formatTimeAgo("2030-06-20T09:25:00.000Z", "UTC", new Date(AT))).toBe(
      "هادي 5 دقايق",
    );
    for (const kind of NOTIFICATION_KINDS)
      expect(
        describeNotification({ kind, startsAt: null }, { who: "A", tz: "UTC" })
          .title,
      ).toMatch(ARABIC);
  });

  it("libellés partagés complets", () => {
    const ar = labelsFor("ar");
    for (const k of HEALTH_ENTRY_KINDS)
      expect(ar.healthEntry[k].title).toMatch(ARABIC);
    for (const c of DOCUMENT_CATEGORIES)
      expect(ar.documentCategory[c]).toMatch(ARABIC);
    expect(labelsFor("fr").sex.F).toBe("Femme");
    expect(ACTIVITY_ACTIONS.length).toBeGreaterThan(0);
  });

  it("erreurs de l’API : français tel quel, darija par code, repli par statut", () => {
    const e = {
      status: 401,
      code: "INVALID_CREDENTIALS",
      message: "Email ou mot de passe incorrect",
    };
    expect(apiErrorText(e, "fr")).toBe(e.message);
    expect(apiErrorText(e, "ar")).toBe("الإيميل ولا كلمة السر غالطين.");
    expect(
      apiErrorText({ status: 404, code: "SOMETHING_NEW", message: "x" }, "ar"),
    ).toMatch(ARABIC);
    expect(
      apiErrorText(
        {
          status: 409,
          code: "SLOT_UNAVAILABLE",
          message: "x",
          body: { alternatives: [{}] },
        },
        "ar",
      ),
    ).toContain("أقرب");
  });

  it("validation : messages des schémas traduits, messages Zod par défaut en darija", () => {
    const issue = Email.safeParse("pas-un-email").error!.issues[0]!;
    expect(validationText(issue.message, "ar")).toBe("الإيميل ماشي صحيح");
    expect(validationText(issue.message, "fr")).toBe(issue.message);

    z.config(zodDarija());
    try {
      expect(z.string().min(3).safeParse("a").error!.issues[0]!.message).toBe(
        "على الأقل 3 ديال الحروف",
      );
      expect(
        z.object({ a: z.string() }).safeParse({}).error!.issues[0]!.message,
      ).toBe("ضروري");
    } finally {
      z.config({ localeError: undefined });
    }
  });
});
