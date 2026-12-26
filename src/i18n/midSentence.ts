import { getLocale } from ".";

/** Languages that write every noun with a capital: German and Luxembourgish. */
const CAPITAL_NOUNS = new Set(["de", "lb"]);

const keepsCapitals = () => CAPITAL_NOUNS.has(getLocale().split(/[-_]/)[0]);

/**
 * A translated name as it is written inside a sentence: "Metal used" becomes
 * "metal used", and "Metall" stays "Metall". Not for searching or comparing.
 */
export function lowerMidSentence(name: string): string {
  return keepsCapitals() ? name : name.toLowerCase();
}

/** As `lowerMidSentence`, but changes only the first letter. */
export function lowerFirstMidSentence(name: string): string {
  return keepsCapitals() ? name : name.charAt(0).toLowerCase() + name.slice(1);
}
