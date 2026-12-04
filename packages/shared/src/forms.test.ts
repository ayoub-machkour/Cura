import { describe, expect, it } from "vitest";
import { stripEmpty } from "./forms";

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
