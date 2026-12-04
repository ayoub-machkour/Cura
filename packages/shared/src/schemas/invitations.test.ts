import { describe, expect, it } from "vitest";
import { InvitationCode, maskInvitationCode } from "./invitations";

describe("code d'activation", () => {
  it("saisie : majuscules et tiret ajoutés pendant la frappe, jamais plus de 8 caractères", () => {
    expect(maskInvitationCode("ngk")).toBe("NGK");
    expect(maskInvitationCode("ngk4")).toBe("NGK4");
    expect(maskInvitationCode("ngk4b")).toBe("NGK4-B");
    expect(maskInvitationCode("NGK4-BNJW")).toBe("NGK4-BNJW");
    expect(maskInvitationCode("ngk4 bnjw extra")).toBe("NGK4-BNJW");
    // Effacer le caractère après le tiret ne bloque pas sur « NGK4- ».
    expect(maskInvitationCode("NGK4-")).toBe("NGK4");
  });

  it("validation : avec ou sans tiret, espaces et minuscules acceptés", () => {
    for (const typed of ["NGK4-BNJW", "NGK4BNJW", "ngk4 bnjw", " ngk4-bnjw "]) {
      expect(InvitationCode.parse(typed.trim())).toBe("NGK4BNJW");
    }
    expect(InvitationCode.safeParse("NGK4-BNJ").success).toBe(false);
  });
});
