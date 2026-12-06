import type { WaitlistPeriod } from '@cura/shared';
import { localized } from '@/i18n';

export const waitlistText = localized(
  {
    title: (n: number) => `Liste d’attente (${n})`,
    description:
      'Quand une place se libère (annulation) ou qu’un créneau libre correspond déjà au jour et au moment choisis, le premier inscrit qui correspond est prévenu sur son téléphone : la place lui est réservée 30 minutes. S’il ne la prend pas, il n’est pas relancé pour un autre créneau libre avant 2 heures.',
    add: 'Inscrire un patient',
    addTitle: 'Inscrire sur la liste d’attente',
    addDescription: (doctor: string) => `Le patient sera prévenu dès qu’une place se libère chez ${doctor}.`,
    empty: 'Personne sur la liste d’attente.',
    from: 'À partir du',
    to: 'Jusqu’au',
    period: 'Moment de la journée',
    periods: { any: 'Toute la journée', morning: 'Le matin', afternoon: 'L’après-midi' } satisfies Record<WaitlistPeriod, string>,
    range: (from: string, to: string) => (from === to ? `le ${from}` : `du ${from} au ${to}`),
    byPatient: 'Inscrit depuis l’application',
    byCabinet: 'Inscrit par le cabinet',
    offered: (time: string, until: string) => `Place proposée : ${time}, réservée jusqu’à ${until}`,
    noApp: 'Sans l’application, le patient n’est pas prévenu : appelez-le quand une place se libère.',
    remove: 'Retirer',
    removeConfirm: (name: string) => `Retirer ${name} de la liste d’attente ?`,
    submit: 'Inscrire',
  },
  {
    title: (n: number) => `لائحة الانتظار (${n})`,
    description:
      'ملي كتخوى شي بلاصة (إلغاء) ولا كاين ديجا وقت خاوي فالنهار والوقت اللي ختار، أول واحد مسجل كيتوصل بإشعار فالتيليفون ديالو: كتبقى محجوزة ليه 30 دقيقة. إلا ماخداهاش، مايتعاودش يتعلم بوقت خاوي آخر قبل ساعتين.',
    add: 'سجل مريض',
    addTitle: 'التسجيل فلائحة الانتظار',
    addDescription: (doctor: string) => `غادي يتوصل المريض بإشعار ملي تخوى شي بلاصة عند ${doctor}.`,
    empty: 'حتى واحد ماكاين فلائحة الانتظار.',
    from: 'من',
    to: 'حتى',
    period: 'وقت النهار',
    periods: { any: 'النهار كامل', morning: 'الصباح', afternoon: 'العشية' } satisfies Record<WaitlistPeriod, string>,
    range: (from: string, to: string) => (from === to ? `نهار ${from}` : `من ${from} حتى ${to}`),
    byPatient: 'تسجل من التطبيق',
    byCabinet: 'سجلاتو العيادة',
    offered: (time: string, until: string) => `بلاصة مقترحة: ${time}، محجوزة حتى ${until}`,
    noApp: 'بلا التطبيق، المريض ماكيتوصلش بإشعار: عيط ليه ملي تخوى شي بلاصة.',
    remove: 'حيد',
    removeConfirm: (name: string) => `تحيد ${name} من لائحة الانتظار؟`,
    submit: 'سجل',
  },
);
