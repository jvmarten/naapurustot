/**
 * data_sources.json in two: Finland's part, which is bundled, and the other countries', which
 * the app fetches (public/data/country_sources.json). The file itself stays whole: scripts,
 * tests and validate_data.py read it as it is.
 */
export function splitRegistry({ publishers, metrics, countries, ...rest }) {
  const used = (rows) => new Set(Object.values(rows).map((m) => m.publisher));
  const home = used(metrics);
  const away = new Set(Object.values(countries).flatMap((c) => [...used(c.metrics)]));
  const pick = (keep) => Object.fromEntries(Object.entries(publishers).filter(([id]) => keep(id)));
  return {
    home: { ...rest, publishers: pick((id) => home.has(id) || !away.has(id)), metrics },
    abroad: { publishers: pick((id) => away.has(id) && !home.has(id)), countries },
  };
}
