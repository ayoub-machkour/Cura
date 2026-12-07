import {
  ACTIVITY_LABELS,
  ALCOHOL_LABELS,
  CONDITION_STATUS_LABELS,
  DOCTOR_LANGUAGE_LABELS,
  DOCUMENT_CATEGORY_LABELS,
  INSURANCE_LABELS,
  MEDICAL_DOCUMENT_KIND_LABELS,
  COVERAGE_LABELS,
  FAMILY_RELATIVE_LABELS,
  HEALTH_ENTRY_LABELS,
  RELATIONSHIP_LABELS,
  SEX_LABELS,
  SEXES,
  TOBACCO_LABELS,
} from "../constraints";
import type { Locale } from "./locale";

/** Libellés partagés (cabinet et application) dans chaque langue. Le français reste la source. */
const fr = {
  sex: SEX_LABELS,
  healthEntry: HEALTH_ENTRY_LABELS,
  conditionStatus: CONDITION_STATUS_LABELS,
  familyRelative: FAMILY_RELATIVE_LABELS,
  tobacco: TOBACCO_LABELS,
  alcohol: ALCOHOL_LABELS,
  activity: ACTIVITY_LABELS,
  relationship: RELATIONSHIP_LABELS,
  documentCategory: DOCUMENT_CATEGORY_LABELS,
  medicalDocumentKind: MEDICAL_DOCUMENT_KIND_LABELS,
  language: DOCTOR_LANGUAGE_LABELS,
  insurance: INSURANCE_LABELS,
  coverage: COVERAGE_LABELS,
  credentialKind: { diploma: "Diplôme", experience: "Expérience" },
};
export type SharedLabels = typeof fr;

const ar: SharedLabels = {
  sex: { F: "أنثى", M: "ذكر" },
  healthEntry: {
    condition: {
      title: "السوابق المرضية",
      question: "واش عندك شي مرض مزمن ولا طويل؟",
      add: "زيد مرض",
    },
    medication: {
      title: "الدوا الدائم",
      question: "واش كتاخد شي دوا بشكل منتظم؟",
      add: "زيد دوا",
    },
    allergy: {
      title: "الحساسية",
      question: "واش عندك شي حساسية؟",
      add: "زيد حساسية",
    },
    family_history: {
      title: "السوابق فالعائلة",
      question: "واش كاين شي مرض فالعائلة ديالك؟",
      add: "زيد مرض فالعائلة",
    },
    surgery: {
      title: "العمليات الجراحية",
      question: "واش عمرك درتي شي عملية؟",
      add: "زيد عملية",
    },
    vaccine: {
      title: "اللقاحات",
      question: "واش درتي شي لقاحات؟",
      add: "زيد لقاح",
    },
  },
  conditionStatus: { active: "مازال", remission: "تحسن", resolved: "سالا" },
  familyRelative: {
    mother: "الأم",
    father: "الأب",
    sibling: "خو ولا أخت",
    grandparent: "الجد ولا الجدة",
    child: "ولد ولا بنت",
    other: "شي حد آخر من العائلة",
  },
  tobacco: {
    never: "عمري",
    former: "كنت كنكمي وحبست",
    current: "كنكمي (دخان ولا نيكوتين)",
  },
  alcohol: { never: "عمري", occasional: "مرة مرة", regular: "بانتظام" },
  activity: {
    never: "والو",
    weekly_1_2: "مرة ولا جوج فالسيمانة",
    weekly_3_4: "3 ولا 4 مرات فالسيمانة",
    weekly_5_plus: "5 مرات فالسيمانة ولا كثر",
  },
  relationship: {
    child: "ولد ولا بنت",
    parent: "الأب ولا الأم",
    spouse: "الزوج ولا الزوجة",
    sibling: "خو ولا أخت",
    other: "شي حد قريب",
  },
  documentCategory: {
    prescription: "وصفة طبية",
    lab_result: "التحاليل",
    imaging: "الراديو والسكانير",
    report: "تقرير طبي",
    certificate: "شهادة طبية",
    other: "آخر",
  },
  medicalDocumentKind: {
    prescription: "وصفة طبية",
    sick_leave: "شهادة التوقف عن العمل",
    certificate: "شهادة طبية",
    referral: "رسالة توجيه",
  },
  language: {
    ar: "العربية / الدارجة",
    ber: "الأمازيغية",
    fr: "الفرنسية",
    en: "الإنجليزية",
    es: "الإسبانية",
  },
  insurance: {
    cnops: "CNOPS",
    cnss: "CNSS (AMO)",
    amo_tadamon: "أمو تضامن",
    far: "تعاضدية القوات المسلحة",
    private: "التأمينات الخاصة",
  },
  coverage: {
    cnops: "CNOPS",
    cnss: "CNSS (AMO)",
    amo_tadamon: "أمو تضامن",
    far: "تعاضدية القوات المسلحة",
    private: "التأمينات الخاصة",
    none: "حتى تغطية",
  },
  credentialKind: { diploma: "دبلوم", experience: "تجربة" },
};

const LABELS: Record<Locale, SharedLabels> = { fr, ar };

export const labelsFor = (locale: Locale): SharedLabels => LABELS[locale];
export const sexOptionsFor = (locale: Locale) =>
  SEXES.map((value) => ({ value, label: LABELS[locale].sex[value] }));
