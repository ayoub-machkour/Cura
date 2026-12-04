/**
 * Aide aux formulaires (application cabinet et application mobile).
 * '' → undefined, récursivement : un champ facultatif laissé vide est simplement absent,
 * au lieu d'être une valeur invalide (ex. email facultatif vide).
 */
export function stripEmpty(value: unknown): unknown {
  if (value === "") return undefined;
  if (Array.isArray(value)) return value.map(stripEmpty);
  if (
    value !== null &&
    typeof value === "object" &&
    Object.getPrototypeOf(value) === Object.prototype
  ) {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, stripEmpty(v)]),
    );
  }
  return value;
}
