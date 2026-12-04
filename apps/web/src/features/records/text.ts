import { arCount } from '@cura/shared';
import { localized } from '@/i18n';

/** Rapprochement des dossiers (inscription dans l'application ↔ dossier du cabinet). */
export const recordText = localized(
  {
    title: 'Dossiers à rapprocher',
    intro: 'Inscriptions dans l’application qui correspondent à un patient déjà suivi au cabinet.',
    none: 'Aucune demande en attente',
    pending: 'Demandes en attente',
    fromApp: 'Inscription dans l’application',
    appAccount: 'Compte app',
    practiceRecord: 'Dossier du cabinet (conservé)',
    merge: 'Rapprocher',
    notSame: 'Ce n’est pas la même personne',
    confirmTitle: 'Confirmer le rapprochement',
    back: 'Retour',
    mergeForGood: 'Rapprocher définitivement',
    merged: (name: string, moved: number) =>
      `Dossiers rapprochés : ${name} retrouve son historique dans l’application (${moved} rendez-vous rattaché(s)).`,
    checkIdentity:
      'Vérifiez l’identité (date de naissance, téléphone). Les rendez-vous et le profil médical de l’inscription rejoignent le dossier du cabinet.',
    final: 'Cette opération est définitive.',
    // Doublon
    duplicate: 'Doublon',
    duplicateDescription: 'Ce patient avait déjà un dossier au cabinet ? Rapprochez-les pour réunir son historique.',
    requestCreated: 'Demande créée. Validez-la dans',
    report: 'Signaler un doublon',
    keepTitle: 'Dossier existant à conserver',
    keepDescription: 'Ce dossier-ci y sera fusionné après validation.',
    otherRecord: 'Choisissez un autre dossier que celui-ci.',
    createRequest: 'Créer la demande',
  },
  {
    title: 'ملفات خصها تتجمع',
    intro: 'تسجيلات فالتطبيق كتشبه لمريض اللي ديجا متابع فالعيادة.',
    none: 'ماكاين حتى طلب كيتسنى',
    pending: 'الطلبات اللي كتسنى',
    fromApp: 'تسجيل فالتطبيق',
    appAccount: 'حساب التطبيق',
    practiceRecord: 'ملف العيادة (غادي يبقى)',
    merge: 'جمع',
    notSame: 'ماشي نفس الشخص',
    confirmTitle: 'أكّد الجمع',
    back: 'رجوع',
    mergeForGood: 'جمع نهائيا',
    merged: (name, moved) =>
      `الملفات تجمعو: ${name} غادي يلقى التاريخ ديالو فالتطبيق (${moved} ${arCount(moved, 'موعد', 'مواعيد')} تزادو).`,
    checkIdentity: 'تأكد من الهوية (تاريخ الزيادة، التيليفون). المواعيد والملف الطبي ديال التسجيل غادي يدخلو لملف العيادة.',
    final: 'هاد العملية نهائية.',
    duplicate: 'ملف مكرر',
    duplicateDescription: 'هاد المريض كان عندو ملف فالعيادة من قبل؟ جمعهم باش يتجمع التاريخ ديالو.',
    requestCreated: 'الطلب تصايب. أكّدو فـ',
    report: 'بلّغ على ملف مكرر',
    keepTitle: 'الملف القديم اللي غادي يبقى',
    keepDescription: 'هاد الملف غادي يتجمع معاه من بعد التأكيد.',
    otherRecord: 'ختار ملف آخر من غير هادا.',
    createRequest: 'صايب الطلب',
  },
);
