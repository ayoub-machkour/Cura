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

/** Vue minimale des schémas Zod 4 parcourus par `maxLengthOf` (lecture seule). */
interface SchemaNode {
  maxLength?: number | null;
  _zod: {
    def: {
      type: string;
      innerType?: SchemaNode;
      in?: SchemaNode;
      out?: SchemaNode;
      shape?: Record<string, SchemaNode>;
      options?: SchemaNode[];
    };
  };
}

/**
 * Longueur maximale d'un champ texte, lue dans le schéma partagé (la même règle que l'API et la base).
 * Les formulaires s'en servent pour empêcher de taper au-delà. `path` : « label » ou « address.city ».
 * undefined si le champ n'est pas un texte borné.
 */
export function maxLengthOf(schema: unknown, path: string): number | undefined {
  let node = asNode(schema);
  for (const key of path.split(".")) {
    const object = node && findObject(node);
    node = object?._zod.def.shape?.[key];
    if (!node) return undefined;
  }
  return node ? stringMax(node) : undefined;
}

const WRAPPERS = new Set([
  "optional",
  "nullable",
  "default",
  "prefault",
  "readonly",
  "catch",
  "nonoptional",
]);

function asNode(value: unknown): SchemaNode | undefined {
  return value && typeof value === "object" && "_zod" in value
    ? (value as SchemaNode)
    : undefined;
}

function findObject(node: SchemaNode): SchemaNode | undefined {
  const def = node._zod.def;
  if (def.type === "object") return node;
  if (WRAPPERS.has(def.type) && def.innerType) return findObject(def.innerType);
  if (def.type === "pipe")
    return (def.in && findObject(def.in)) ?? (def.out && findObject(def.out));
  return undefined;
}

function stringMax(node: SchemaNode): number | undefined {
  const def = node._zod.def;
  if (def.type === "string") return node.maxLength ?? undefined;
  if (WRAPPERS.has(def.type) && def.innerType) return stringMax(def.innerType);
  if (def.type === "pipe") {
    const found = [def.in, def.out]
      .map((n) => (n ? stringMax(n) : undefined))
      .filter((n): n is number => n !== undefined);
    return found.length ? Math.min(...found) : undefined;
  }
  if (def.type === "union" && def.options?.length) {
    const found = def.options.map(stringMax);
    return found.every((n) => n !== undefined)
      ? Math.max(...(found as number[]))
      : undefined;
  }
  return undefined;
}
