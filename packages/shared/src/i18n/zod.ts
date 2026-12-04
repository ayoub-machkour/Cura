import type { z } from "zod";

type Issue = Parameters<NonNullable<z.core.$ZodConfig["localeError"]>>[0];

/**
 * Messages Zod par défaut en darija (champ vide, trop court, trop long…), pour z.config().
 * Les messages propres aux schémas partagés sont traduits à l'affichage (validationText).
 */
export function zodDarija(): Pick<z.core.$ZodConfig, "localeError"> {
  return {
    localeError: (issue: Issue) => {
      switch (issue.code) {
        case "invalid_type":
          return issue.input === undefined ||
            issue.input === null ||
            issue.input === ""
            ? "ضروري"
            : "القيمة ماشي صحيحة";
        case "too_small": {
          const min = Number(issue.minimum);
          if (issue.origin === "string")
            return min <= 1 ? "ضروري" : `على الأقل ${min} ديال الحروف`;
          if (issue.origin === "array" || issue.origin === "set")
            return `ختار على الأقل ${min}`;
          return `خصو يكون ${issue.inclusive ? "على الأقل" : "كثر من"} ${min}`;
        }
        case "too_big": {
          const max = Number(issue.maximum);
          if (issue.origin === "string") return `${max} ديال الحروف على الأكثر`;
          if (issue.origin === "array" || issue.origin === "set")
            return `${max} على الأكثر`;
          return `خصو يكون ${issue.inclusive ? "على الأكثر" : "قل من"} ${max}`;
        }
        case "invalid_format":
          return issue.format === "email"
            ? "الإيميل ماشي صحيح"
            : "الشكل ماشي صحيح";
        case "not_multiple_of":
          return `خصو يكون مضاعف ديال ${String(issue.divisor)}`;
        case "invalid_value":
          return "ختار وحدة من الاختيارات";
        default:
          return "القيمة ماشي صحيحة";
      }
    },
  };
}
