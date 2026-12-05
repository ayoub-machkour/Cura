/**
 * Alerte « un accès à votre dossier a été ouvert dans l'application », fonction PURE.
 *
 * Envoyée à l'email du dossier (et au compte du patient), pas à celui qui vient d'utiliser le
 * code : si quelqu'un d'autre (y compris un membre du personnel) a activé l'accès avec sa propre
 * adresse, le patient l'apprend tout de suite. Bilingue (français et darija) : la langue du
 * destinataire n'est pas toujours connue. Aucune donnée de santé.
 */
import { maskEmail } from '@cura/shared';
import type { EmailMessage } from '../../infra/email';

export interface AccessAlertInput {
  clinicName: string;
  patientFirstName: string;
  /** Email du compte qui a obtenu l'accès (masqué dans le message). */
  accountEmail: string;
  purpose: 'account' | 'family_link';
}

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function buildAccessAlertEmail(input: AccessAlertInput): Omit<EmailMessage, 'to'> {
  const who = maskEmail(input.accountEmail);
  const name = input.patientFirstName;
  const fr =
    input.purpose === 'account'
      ? `Un compte de l’application a été activé aujourd’hui pour le dossier de ${name}, avec l’adresse ${who}.`
      : `Le dossier de ${name} a été rattaché aujourd’hui au compte famille ${who} dans l’application.`;
  const ar =
    input.purpose === 'account'
      ? `تفعّل اليوم حساب فالتطبيق للملف ديال ${name}، بالعنوان ${who}.`
      : `الملف ديال ${name} تزاد اليوم لحساب العائلة ${who} فالتطبيق.`;
  const frOk = 'Si c’est vous, ou un proche que vous avez autorisé, il n’y a rien à faire.';
  const frWarn = 'Sinon, prévenez le cabinet au plus vite : il retirera cet accès immédiatement.';
  const arOk = 'إلا كنتي نتا ولا شي حد قريب سمحتي ليه، ماكاين ما يدار.';
  const arWarn = 'إلا لا، علّم العيادة دغيا: غادي يحيدو هاد الولوج فالحين.';
  const automatic = 'Message automatique, merci de ne pas y répondre. · ميساج أوتوماتيكي، عافاك ماتجاوبش عليه.';

  const subject = `${input.clinicName} : accès à votre dossier dans l’application · الولوج للملف ديالك`;
  const text = [fr, frOk, frWarn, '', ar, arOk, arWarn, '', input.clinicName, automatic].join('\n');
  const e = escapeHtml;
  const html = `<!doctype html>
<html lang="fr"><body style="margin:0;padding:24px;background:#f4f6f8;font-family:Arial,Helvetica,sans-serif;color:#1f2933">
<table role="presentation" width="100%" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;padding:24px">
<tr><td>
<p style="margin:0 0 4px;color:#52606d;font-size:14px">${e(input.clinicName)}</p>
<p>${e(fr)}</p>
<p>${e(frOk)}</p>
<p style="font-weight:600;color:#b91c1c">${e(frWarn)}</p>
<hr style="border:none;border-top:1px solid #e4e7eb;margin:20px 0">
<div lang="ar-MA" dir="rtl" style="text-align:right">
<p>${e(ar)}</p>
<p>${e(arOk)}</p>
<p style="font-weight:600;color:#b91c1c">${e(arWarn)}</p>
</div>
<p style="color:#9aa5b1;font-size:12px">${e(automatic)}</p>
</td></tr></table></body></html>`;
  return { subject, text, html };
}
