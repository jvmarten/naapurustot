/**
 * Ympäristö: traffic noise and flood hazard AT the point, asked of the publishers
 * (env.ts), plus their map layers to switch on. Missing noise is "not mapped here", never
 * "quiet": the EU mapping covers the busiest roads, streets and railways only.
 */
import React, { useEffect, useState } from 'react';
import { t, fillTemplate } from './i18nBits';
import { noiseTileUrl, NOISE_LEGEND } from '../../../utils/noiseWms';
import { noiseAt, floodAt, FLOOD_TILES, FLOOD_LEGEND, GUIDELINE, NOISE_BANDS, type NoiseAt, type FloodClass, type Period } from './env';
import { drop } from './mapUtil';
import { Note, Panel, Pills, type TabProps } from './shared';
import { CityNoiseCard } from './helsinkiLazy';

const bandColor = (db: number) => NOISE_BANDS.find(([lo]) => lo === db)?.[1] ?? '#94a3b8';
const bandText = (db: number) => (db >= 75 ? `> 75 dB` : `${db}–${db + 5} dB`);

const Pill: React.FC<{ db: number | null }> = ({ db }) => db == null
  ? <span className="text-xs text-surface-600">{t('explorer.noise_none')}</span>
  : <span className="inline-block rounded-md px-2 py-0.5 text-xs font-semibold text-surface-900" style={{ background: bandColor(db) }}>{bandText(db)}</span>;

/** The 40…75+ dB scale with the point's day and night bands outlined. */
const Scale: React.FC<{ marks: number[] }> = ({ marks }) => (
  <div>
    <div className="flex gap-0.5">
      {NOISE_BANDS.map(([lo, c]) => (
        <span key={lo} className={`h-3 flex-1 rounded-sm ${marks.includes(lo) ? 'ring-2 ring-surface-900 dark:ring-white ring-offset-1 ring-offset-surface-50 dark:ring-offset-surface-900' : ''}`} style={{ background: c }} />
      ))}
    </div>
    <div className="mt-1 flex justify-between text-[10px] tabular-nums text-surface-600">
      {NOISE_BANDS.map(([lo]) => <span key={lo}>{lo}</span>)}<span>dB</span>
    </div>
  </div>
);

export const EnvTab: React.FC<TabProps> = (tp) => {
  const { map, point, pointLabel } = tp;
  const [noise, setNoise] = useState<NoiseAt | null | undefined>(undefined);
  const [flood, setFlood] = useState<FloodClass | undefined | 'error'>(undefined);
  // One noise map at a time: the national one, or in Helsinki the city's own.
  const [noiseMap, setNoiseMap] = useState<{ city: boolean; show: 'off' | Period }>({ city: false, show: 'day' });
  const showNoise = noiseMap.city ? 'off' : noiseMap.show;
  const setShowNoise = (show: 'off' | Period) => setNoiseMap({ city: false, show });
  const [showFlood, setShowFlood] = useState<'off' | 'on'>('off');

  useEffect(() => {
    const ac = new AbortController();
    setNoise(undefined); setFlood(undefined);
    noiseAt(point, ac.signal).then(setNoise, (e) => { if (!ac.signal.aborted) { console.warn(e); setNoise(null); } });
    floodAt(point, ac.signal).then(setFlood, () => { if (!ac.signal.aborted) setFlood('error'); });
    return () => ac.abort();
  }, [point]);

  useEffect(() => {
    if (!map) return;
    drop(map, ['env-noise'], ['env-noise']);
    if (showNoise !== 'off') {
      map.addSource('env-noise', { type: 'raster', tiles: [noiseTileUrl(showNoise)], tileSize: 256, attribution: 'Melu © <a href="https://vayla.fi/vaylista/aineistot/avoindata" target="_blank">Väylävirasto</a> (CC BY 4.0)' });
      map.addLayer({ id: 'env-noise', type: 'raster', source: 'env-noise', paint: { 'raster-opacity': 0.6 } }, 'nb-fill');
    }
    return () => drop(map, ['env-noise'], ['env-noise']);
  }, [map, showNoise]);

  useEffect(() => {
    if (!map) return;
    drop(map, ['env-flood'], ['env-flood']);
    if (showFlood === 'on') {
      map.addSource('env-flood', { type: 'raster', tiles: [FLOOD_TILES], tileSize: 256, attribution: 'Tulva © Syke ja ELY-keskukset (CC BY 4.0)' });
      map.addLayer({ id: 'env-flood', type: 'raster', source: 'env-flood', paint: { 'raster-opacity': 0.8 } }, 'nb-fill');
    }
    return () => drop(map, ['env-flood'], ['env-flood']);
  }, [map, showFlood]);

  const over = noise && (['road', 'rail'] as const).some((s) =>
    (noise[s].day ?? 0) >= GUIDELINE.day || (noise[s].night ?? 0) >= GUIDELINE.night);
  const marks = noise ? [noise.road.day, noise.road.night, noise.rail.day, noise.rail.night].filter((v): v is number => v != null) : [];

  return (
    <div className="space-y-3">
      <Panel title={t('explorer.env_title')} sub={fillTemplate(t('explorer.click_to_check'), { place: pointLabel })}>
        <h4 className="font-semibold">{t('explorer.noise')}</h4>
        {noise === undefined ? <p className="text-xs text-surface-600">…</p> : noise === null ? (
          <p className="text-xs text-red-600 dark:text-red-400">{t('explorer.env_failed')}</p>
        ) : (
          <>
            <table className="w-full text-sm">
              <thead><tr className="text-xs text-surface-600"><th /><th className="text-left font-normal">{t('explorer.noise_day')}</th><th className="text-left font-normal">{t('explorer.noise_night')}</th></tr></thead>
              <tbody>
                {(['road', 'rail'] as const).map((s) => (
                  <tr key={s}><td className="py-1 pr-2">{t(s === 'road' ? 'explorer.noise_road' : 'explorer.noise_rail')}</td><td><Pill db={noise[s].day} /></td><td><Pill db={noise[s].night} /></td></tr>
                ))}
              </tbody>
            </table>
            <Scale marks={marks} />
            {over && <p className="rounded-lg bg-amber-50 dark:bg-amber-900/30 text-amber-800 dark:text-amber-200 px-3 py-2 text-xs">{t('explorer.noise_over')}</p>}
          </>
        )}
        <Note>{t('explorer.noise_explain')}</Note>
      </Panel>
      <CityNoiseCard {...tp} show={noiseMap.city ? noiseMap.show : 'off'} setShow={(show) => setNoiseMap({ city: true, show })} />
      <Panel title={t('explorer.flood')}>
        <p className="text-sm">{flood === undefined ? '…' : flood === 'error' ? t('explorer.env_failed')
          : flood === null ? t('explorer.flood_none') : flood === 'water' ? t('explorer.flood_water')
          : fillTemplate(t('explorer.flood_yes'), { n: String(flood) })}</p>
        <Note>{t('explorer.flood_source')}</Note>
      </Panel>
      <Panel title={t('explorer.show_on_map')}>
        <Pills label={t('explorer.noise_short')} value={showNoise} onChange={setShowNoise}
          options={[['off', t('explorer.off')], ['day', t('explorer.noise_day')], ['night', t('explorer.noise_night')]]} />
        {showNoise !== 'off' && <img src={NOISE_LEGEND} alt={t('explorer.noise_legend')} width={81} height={160} className="rounded" />}
        <Pills label={t('explorer.flood_short')} value={showFlood} onChange={setShowFlood}
          options={[['off', t('explorer.off')], ['on', t('explorer.flood_show')]]} />
        {showFlood === 'on' && <img src={FLOOD_LEGEND} alt={t('explorer.flood')} className="rounded" />}
      </Panel>
    </div>
  );
};
