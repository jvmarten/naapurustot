/** Every country's areas as committed, one file per country, in the registry's order. */
import fi from '../data/region_properties.json';
import se from '../../public/data/region_properties/se.json';
import no from '../../public/data/region_properties/no.json';
import nl from '../../public/data/region_properties/nl.json';
import ie from '../../public/data/region_properties/ie.json';
import uk from '../../public/data/region_properties/uk.json';
import es from '../../public/data/region_properties/es.json';
import fr from '../../public/data/region_properties/fr.json';
import { decodeColumnar } from '../utils/columnar';
import type { CountryId } from '../utils/countries';

export const AREA_FILES: Record<CountryId, { format: string; keys: string[]; cols: unknown[][] }> = { fi, se, no, nl, ie, uk, es, fr } as never;

export const areasOf = <T = Record<string, unknown>>(country: CountryId) => decodeColumnar<T>(AREA_FILES[country]);

export const allAreas = <T = Record<string, unknown>>() => (Object.keys(AREA_FILES) as CountryId[]).flatMap((c) => areasOf<T>(c));
