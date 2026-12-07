import { afterEach, describe, expect, it } from "vitest";
import { setDisplayLocale } from "../i18n/locale";
import { formatPrice } from "./dates";
import { describeNotification, paymentSummary } from "./notifications";

afterEach(() => setDisplayLocale("fr"));

describe("montants et règlement en darija", () => {
  it("درهم au lieu de MAD, sans centimes inutiles ni séparateur de milliers", () => {
    expect(formatPrice(20000, "MAD", "ar")).toBe("200 درهم");
    expect(formatPrice(5050, "MAD", "ar")).toBe("50,50 درهم");
    expect(formatPrice(150000, "MAD", "ar")).toBe("1500 درهم");
    expect(formatPrice(20000, "MAD", "fr")).toMatch(/^200,00\sMAD$/);
  });

  it("le règlement se lit en une phrase arabe, sans nom ni mot en français", () => {
    setDisplayLocale("ar");
    const partial = paymentSummary({
      amountCents: 20000,
      remainingCents: 5000,
    });
    expect(partial).toBe("خلصتي 200 درهم وباقي ليك 50 درهم");
    const view = describeNotification(
      { kind: "payment_received", startsAt: null },
      { who: "Leila", tz: "UTC", doctor: "Dr Benali", payment: partial },
    );
    expect(view.body).toBe(partial);
    expect(`${view.title}${view.body}`).not.toMatch(/[A-Za-z]/);
    expect(paymentSummary({ amountCents: 20000, remainingCents: 0 })).toBe(
      "خلصتي 200 درهم، كلشي مخلص",
    );
  });
});
