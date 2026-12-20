/** t() plus a local {token} filler, so the explorer chunk need not import areaSummary.ts for one helper. */
export { t } from '../../../utils/i18n';

export function fillTemplate(s: string, tokens: Record<string, string>): string {
  return s.replace(/\{(\w+)\}/g, (m, k: string) => tokens[k] ?? m);
}
