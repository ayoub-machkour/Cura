import { LIMITS } from "../constraints";
import type { Locale } from "./locale";

/**
 * Messages d'erreur en darija. L'API répond toujours en français avec un CODE stable : l'écran
 * affiche le message de l'API en français, et sa traduction par code en darija. Un code inconnu
 * (ajouté plus tard côté serveur) retombe sur un message générique selon le statut HTTP, jamais
 * sur un mélange de langues.
 */
const API_ERRORS_AR: Record<string, string> = {
  // Connexion et session
  INVALID_CREDENTIALS: "الإيميل ولا كلمة السر غالطين.",
  ACCOUNT_BLOCKED:
    "العيادة وقّفات الحساب ديالك فالتطبيق. تاصل بالعيادة باش تعرف علاش.",
  WRONG_PASSWORD: "كلمة السر الحالية غالطة.",
  PASSWORD_CHANGE_REQUIRED: "ختار كلمة السر ديالك قبل ما تكمل.",
  SECRETARY_LIMIT: `${LIMITS.maxSecretaries} ديال الحسابات ديال السكرتارية على الأكثر. وقّف شي حساب قبل.`,
  ACCOUNT_LOCKED: "الحساب تبلوكا شوية. عاود جرب من بعد 15 دقيقة.",
  INVALID_LOGIN_CODE: "الكود غالط. عاود جرب.",
  LOGIN_CODE_EXPIRED:
    "هاد الكود ما بقاش صالح. عاود دخل بكلمة السر باش يوصلك كود جديد.",
  LOGIN_CODE_RESEND_TOO_SOON: "تسنا شوية قبل ما تطلب كود جديد.",
  TOO_MANY_LOGIN_CODES:
    "طلبتي بزاف ديال الكودات لهاد الحساب. عاود جرب من بعد ساعة، ولا علّم الطبيب الرئيسي إلا ماشي نتا.",
  LOGIN_CODE_EMAIL_FAILED:
    "الكود ما قدرش يتصيفط فالإيميل. عاود جرب من بعد شي دقايق.",
  STAFF_USE_CABINET_APP: "حساب الموظفين: دخل من تطبيق العيادة فالمتصفح.",
  RESET_LINK_INVALID: "هاد الرابط ما بقاش صالح. طلب رابط جديد.",
  INVALID_REFRESH_TOKEN: "سالات الجلسة ديالك، عاود دخل.",
  SESSION_INVALID: "سالات الجلسة ديالك، عاود دخل.",
  SESSION_REVOKED: "تسدات الجلسة ديالك. عاود دخل.",
  TOKEN_INVALID: "سالات الجلسة ديالك، عاود دخل.",
  UNAUTHORIZED: "خصك تدخل للحساب ديالك.",
  EMAIL_TAKEN: "كاين حساب ديجا بهاد الإيميل.",
  INVALID_INVITATION:
    "الكود ديال التفعيل غالط ولا سالا، ولا تاريخ الازدياد ماشي هو هداك. تاصل بالعيادة.",
  PATIENT_ALREADY_HAS_ACCOUNT: "هاد الملف مربوط ديجا بشي حساب.",
  INVALID_LINK:
    "هاد الرابط ماخدامش. خدم بالرابط اللي جاك فالإيميل ولا دخل للتطبيق.",
  LINK_EXPIRED: "هاد الرابط سالا: الموعد بدا ديجا. تاصل بالعيادة إلا احتجتي.",
  DELAY_RECENTLY_ANNOUNCED:
    "ياالله تعلن على تعطال: تسنى 5 دقايق قبل ما تعلن على واحد آخر.",
  ACCESS_NOT_ACTIVE: "الولوج ديالك ماشي مفعّل فهاد الفترة.",
  ACCESS_ENDED: "هاد الولوج سالا: زيد ولوج جديد.",
  // Rendez-vous
  SLOT_UNAVAILABLE: "هاد الوقت مابقاش متاح.",
  PATIENT_TIME_CONFLICT: "عندو ديجا موعد فهاد الوقت. ختار وقت آخر.",
  NOT_CANCELLABLE: "هاد الموعد مايمكنش يتلغى.",
  PRACTICE_CLOSED:
    "العيادة مسدودة هاد النهار (عطلة ولا الطبيب فكونجي). ختار نهار آخر.",
  CLOSURE_IN_PAST: "هاد المدة فاتت ديجا.",
  NOT_A_HOLIDAY: "هاد النهار ماشي عطلة رسمية.",
  APPOINTMENT_CANCELLED: "هاد الموعد تلغى.",
  TYPE_NOT_BOOKABLE_ONLINE: "هاد الخدمة ماكتحجزش من التطبيق.",
  TYPE_NOT_OFFERED:
    "هاد الخدمة ماكيقدمهاش هاد الطبيب. ختار خدمة من اللائحة ديالو.",
  TYPE_TOO_LONG: "المدة ديال هاد الخدمة كثر من الوقت المتاح.",
  PATIENT_REQUIRED: "قول لينا لمن غادي تحجز.",
  INVALID_FOLLOW_UP: "موعد المراقبة خصو يكون من بعد فحص لنفس المريض.",
  DOCTOR_BUSY: "الطبيب عندو ديجا مريض فالفحص.",
  PATIENT_ALREADY_IN_QUEUE: "هاد المريض ديجا فقاعة الانتظار ولا فالفحص.",
  ACTION_NOT_ALLOWED: "هاد العملية مامسموحاش دابا.",
  UNAVAILABLE: "هاد الشي ماشي متاح دابا.",
  // Famille et dossiers
  ALREADY_LINKED: "هاد الشخص مربوط ديجا بهاد الحساب.",
  CANNOT_LINK_SELF: "هاد الملف ديالك نتا: ماخصكش تزيدو للعائلة.",
  FAMILY_LIMIT_REACHED: `الحساب يقدر يسير ${LIMITS.maxDependents} ديال الناس على الأكثر. تاصل بالعيادة.`,
  GUARDIAN_MUST_BE_PATIENT_ACCOUNT:
    "غير حساب ديال مريض فالتطبيق اللي يقدر يسير العائلة.",
  NATIONAL_ID_TAKEN: "كاين ديجا مريض بهاد رقم البطاقة الوطنية.",
  ALREADY_REQUESTED: "كاين ديجا طلب ديال الجمع بين هاد جوج ملفات.",
  ALREADY_DECIDED: "هاد الطلب تعالج ديجا.",
  PATIENT_GONE: "واحد من جوج ملفات مابقاش (يمكن تجمع ديجا). رفض هاد الطلب.",
  SAME_PATIENT: "ختار جوج ملفات مختلفين.",
  // Santé et documents
  HEALTH_KIND_IMMUTABLE: "مايمكنش تبدل الخانة: مسحو وزيدو فالخانة الصحيحة.",
  HEALTH_LIMIT: `${LIMITS.healthEntriesPerKind} حاجة على الأكثر فهاد الخانة.`,
  DOCUMENT_TOO_LARGE: `الفيشي كبير بزاف: ${LIMITS.documentMaxBytes / 1024 / 1024} ميغا على الأكثر.`,
  DOCUMENT_TYPE_NOT_ALLOWED: "الأنواع المقبولة: PDF ولا JPG ولا PNG.",
  DOCUMENT_TYPE_MISMATCH: "المحتوى ديال الفيشي مامتافقش مع النوع ديالو.",
  DOCUMENT_ACTIVE_CONTENT:
    "هاد PDF فيه محتوى خطير (سكريبت، فيشي مخبي ولا برنامج كيتشعل): ترفض باش نحميوك. صيفط تصويرة ديال الوثيقة فبلاصتو.",
  DOCUMENT_UNREADABLE: "التصويرة ماكتقراش ولا مخسرة.",
  DOCUMENT_EMPTY: "الفيشي خاوي.",
  DOCUMENT_QUOTA: "المساحة ديال الوثائق فهاد الملف عامرة. مسح شي وثائق قدام.",
  // Cabinet
  CODE_TAKEN: "هاد الكود ديال الخدمة كاين ديجا عند هاد الطبيب.",
  DOCTOR_NOT_FOUND: "هاد الطبيب ماكاينش.",
  DOCTOR_ALREADY_LINKED: "هاد الطبيب عندو ديجا حساب.",
  REGISTRATION_NUMBER_TAKEN: "هاد رقم التسجيل مستعمل ديجا.",
  CANNOT_DEACTIVATE_SELF: "ماتقدرش توقف الحساب ديالك نتا.",
  NO_TITULAR: "زيد الطبيب الرئيسي ديال العيادة قبل.",
  INVALID_CURSOR: "وقع مشكل فالتحميل. عاود جرب.",
  // Génériques
  NOT_FOUND: "هاد الشي ماكاينش ولا تمسح.",
  FORBIDDEN: "ماعندكش الحق تدير هاد العملية.",
  VALIDATION_ERROR: "شي معلومات ماشي صحيحة. راجعهم وعاود جرب.",
  RATE_LIMITED: "جربتي بزاف ديال المرات. تسنى شوية وعاود جرب.",
  NETWORK_ERROR: "ماكاينش الاتصال. شوف الأنترنت ديالك وعاود جرب.",
};

const SLOT_WITH_ALTERNATIVES_AR =
  "هاد الوقت مابقاش متاح. ها أقرب الأوقات المتاحة.";
export const UNEXPECTED_ERROR: Record<Locale, string> = {
  fr: "Une erreur inattendue est survenue. Réessayez.",
  ar: "وقع واحد المشكل. عاود جرب.",
};

function byStatus(status: number): string {
  if (status === 0) return API_ERRORS_AR.NETWORK_ERROR!;
  if (status === 401) return API_ERRORS_AR.UNAUTHORIZED!;
  if (status === 403) return API_ERRORS_AR.FORBIDDEN!;
  if (status === 404) return API_ERRORS_AR.NOT_FOUND!;
  if (status === 429) return API_ERRORS_AR.RATE_LIMITED!;
  if (status === 400 || status === 422) return API_ERRORS_AR.VALIDATION_ERROR!;
  if (status >= 500) return "الخدمة ماخدامة دابا. عاود جرب من بعد شوية.";
  return UNEXPECTED_ERROR.ar;
}

/** Message d'une erreur de l'API dans la langue de l'utilisateur. */
export function apiErrorText(
  error: { status: number; code: string; message: string; body?: unknown },
  locale: Locale,
): string {
  if (locale === "fr") return error.message;
  if (error.code === "SLOT_UNAVAILABLE") {
    const alternatives = (
      error.body as { alternatives?: unknown[] } | undefined
    )?.alternatives;
    return alternatives && alternatives.length > 0
      ? SLOT_WITH_ALTERNATIVES_AR
      : API_ERRORS_AR.SLOT_UNAVAILABLE!;
  }
  return API_ERRORS_AR[error.code] ?? byStatus(error.status);
}

/**
 * Messages de validation des schémas partagés (rédigés en français dans les schémas, utilisés
 * aussi par l'API) : traduits à l'affichage. Les messages Zod par défaut sont, eux, produits
 * directement en darija (voir zodDarija).
 */
const VALIDATION_AR: Record<string, string> = {
  "Adresse email invalide": "الإيميل ماشي صحيح",
  "Le code a 6 chiffres": "الكود فيه 6 ديال الأرقام",
  "Année invalide": "العام ماشي صحيح",
  "Précisez le motif (3 caractères au moins)": "كتب السبب (3 حروف على الأقل)",
  "Choisissez un mot de passe différent de l’actuel":
    "ختار كلمة سر مختلفة على اللي عندك دابا",
  "Caractères non autorisés dans le nom": "كاينين حروف مامسموحينش فالكنية",
  "Caractères non autorisés": "كاينين حروف مامسموحينش",
  "Code d’activation invalide": "الكود ديال التفعيل ماشي صحيح",
  "Code en MAJUSCULES, chiffres, _": "الكود: حروف كبار، أرقام ولا _",
  "Le nom doit contenir des lettres": "السمية خاصها يكون فيها حروف",
  "Format HH:MM attendu": "كتب الساعة هكا: 09:30",
  "Identifiant invalide": "المعرّف ماشي صحيح",
  "La date ne peut pas être dans le futur": "التاريخ مايمكنش يكون فالمستقبل",
  "Lien invalide": "الرابط ماشي صحيح",
  "Nom de fichier invalide": "سمية الفيشي ماشي صحيحة",
  "Numéro marocain attendu, ex. 06 12 34 56 78":
    "كتب نمرة مغربية، بحال 06 12 34 56 78",
  Obligatoire: "ضروري",
  "Une décimale au plus": "رقم واحد من بعد الفاصلة على الأكثر",
  [`Au moins ${LIMITS.password.min} caractères`]: `على الأقل ${LIMITS.password.min} ديال الحروف`,
  [`Au moins ${LIMITS.password.min} caractères, sans compter les espaces au début et à la fin`]: `على الأقل ${LIMITS.password.min} ديال الحروف، بلا الفراغات اللي فالبداية ولا فالخر`,
  "Aucun champ à modifier": "ماكاين حتى حاجة تبدلات",
  "Choisissez Femme ou Homme": "ختار ذكر ولا أنثى",
  "Date de naissance invalide": "تاريخ الازدياد ماشي صحيح",
  "La date de fin doit être postérieure ou égale à la date de début":
    "تاريخ النهاية خصو يكون نفس النهار ولا من بعد البداية",
  "La date de naissance ne peut pas être dans le futur":
    "تاريخ الازدياد مايمكنش يكون فالمستقبل",
  "La fin doit être le même jour ou après le début":
    "النهاية خصها تكون نفس النهار ولا من بعد البداية",
  "La plage horaire doit contenir au moins un créneau":
    "الفترة خصها يكون فيها على الأقل وقت واحد",
  "Le nom et le téléphone du contact d’urgence vont ensemble":
    "السمية والتيليفون ديال الشخص اللي نعيطو ليه فالطوارئ خصهم يكونو بجوج",
  "Les balises HTML ne sont pas autorisées": "الكود HTML مامسموحش",
  "Saisissez un nombre": "كتب رقم",
  [`Durée multiple de ${LIMITS.appointmentDurationMinutes.step} minutes attendue`]: `المدة خصها تكون مضاعف ديال ${LIMITS.appointmentDurationMinutes.step} دقايق`,
  [`Période limitée à ${LIMITS.slotGenerationMaxDays} jours`]: `الفترة ماتفوتش ${LIMITS.slotGenerationMaxDays} يوم`,
  "Indiquez la taille, le poids ou les deux": "كتب الطول ولا الوزن ولا بجوج",
  "Indiquez l’année": "كتب العام",
  "Indiquez l’état actuel": "قول كيفاش هو دابا",
  "Qui est concerné ?": "شكون المعني؟",
  "Réservé aux antécédents familiaux": "غير للسوابق فالعائلة",
  "Réservé aux antécédents médicaux": "غير للسوابق المرضية",
};

/** Message de validation (schéma partagé, API ou Zod) dans la langue de l'utilisateur. */
export const validationText = (message: string, locale: Locale): string =>
  locale === "ar" ? (VALIDATION_AR[message] ?? message) : message;
