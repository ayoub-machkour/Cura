import { describe, expect, it } from "vitest";
import { directionsLinks, mapLink, parseLocation } from "./directions";

const CABINET = { latitude: 33.573109, longitude: -7.589843 };

describe("itinéraire vers le cabinet", () => {
  it("liens Google Maps et Waze en mode navigation vers le point exact", () => {
    expect(directionsLinks(CABINET)).toEqual({
      googleMaps:
        "https://www.google.com/maps/dir/?api=1&destination=33.573109,-7.589843",
      waze: "https://waze.com/ul?ll=33.573109,-7.589843&navigate=yes",
    });
    expect(mapLink(CABINET)).toBe(
      "https://www.google.com/maps/search/?api=1&query=33.573109,-7.589843",
    );
  });

  it("lit la position dans un lien Google Maps ou Waze collé, ou des coordonnées tapées", () => {
    const cases = [
      "https://www.google.com/maps/place/Cabinet/@33.5731,-7.5898,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d33.573109!4d-7.589843",
      "https://maps.google.com/?q=33.573109,-7.589843",
      "https://www.google.com/maps/search/?api=1&query=33.573109%2C-7.589843",
      "https://waze.com/ul?ll=33.573109,-7.589843&navigate=yes",
      "33.573109, -7.589843",
      " 33.573109 -7.589843 ",
    ];
    for (const text of cases) expect(parseLocation(text)).toEqual(CABINET);
    // Centre de la carte seulement : moins précis, mais exploitable.
    expect(
      parseLocation("https://www.google.com/maps/@33.5731,-7.5898,15z"),
    ).toEqual({
      latitude: 33.5731,
      longitude: -7.5898,
    });
  });

  it("rien d'exploitable : lien court, texte, coordonnées impossibles", () => {
    expect(parseLocation("https://maps.app.goo.gl/AbCdEf123")).toBeNull();
    expect(parseLocation("Boulevard Zerktouni, Casablanca")).toBeNull();
    expect(parseLocation("123.5, -7.5")).toBeNull();
  });
});
