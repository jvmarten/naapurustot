import { BRAND } from '../utils/site';

/** The site's name as its logo, in the surrounding text's size and weight. */
export function Wordmark({ accent = 'text-brand-600 dark:text-brand-400' }: { accent?: string }) {
  return <>{BRAND.logo[0]}<span className={accent}>{BRAND.logo[1]}</span></>;
}
