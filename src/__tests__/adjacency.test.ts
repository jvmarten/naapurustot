import { describe, it, expect } from 'vitest';
import { neighborsFromGraph } from '../utils/adjacency';
import graphData from '../data/adjacency.json';
import type { Feature } from 'geojson';

function feat(pno: string): Feature {
  return {
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]] },
    properties: { pno, nimi: pno },
  };
}

// CF-12: the runtime adjacency lookup — reads the precomputed pno -> [neighbours]
// graph and filters to areas actually loaded, so every chip is clickable.
describe('CF-12 neighborsFromGraph (adjacency lookup)', () => {
  const graph = {
    '00100': ['00120', '00130', '00200'],
    '00120': ['00100'],
    '00130': ['00100'],
    '00200': ['00100'],
  };

  it('returns the graph neighbours that exist in the loaded features', () => {
    const features = ['00100', '00120', '00130', '00200'].map(feat);
    expect(neighborsFromGraph(graph, '00100', features)).toEqual(['00120', '00130', '00200']);
  });

  it('drops neighbours absent from the loaded features (e.g. another region)', () => {
    // 00130 is not loaded — it must not surface as a clickable chip.
    const features = ['00100', '00120', '00200'].map(feat);
    expect(neighborsFromGraph(graph, '00100', features)).toEqual(['00120', '00200']);
  });

  it('returns null for a pno missing from the graph (signals geometry fallback)', () => {
    const features = ['00100', '09999'].map(feat);
    expect(neighborsFromGraph(graph, '09999', features)).toBeNull();
  });

  it('returns an empty array for an island whose graph entry is empty', () => {
    expect(neighborsFromGraph({ '00100': [] }, '00100', [feat('00100')])).toEqual([]);
  });
});

// An island touches nothing, yet people think of the shore across the strait as next door.
describe('adjacency.json across water', () => {
  const graph = graphData as unknown as Record<string, string[]>;
  it('gives Kulosaari the shores and islands across its straits', () => {
    expect(graph['00570']).toEqual(['00540', '00590', '00810', '00840']);
  });
  it('is symmetric and leaves no area without a neighbour', () => {
    // One expect for all: an expect per pair (130,000 of them) runs for seconds.
    const wrong: string[] = [];
    for (const [pno, ns] of Object.entries(graph)) {
      if (ns.length === 0) wrong.push(`${pno} has no neighbour`);
      for (const n of ns) if (!graph[n]?.includes(pno)) wrong.push(`${n} -> ${pno}`);
    }
    expect(wrong).toEqual([]);
  });
});
