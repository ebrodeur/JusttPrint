import { describe, expect, it } from 'vitest';
import type { PrinterLive, PrinterLoads } from '../api';
import { loadedSpools } from './LoadedFilament';

// The printer tile's strip (fork): a slot without a spool shows what the printer says is in it.
const loads: PrinterLoads = {
  printerId: 1,
  direct: null,
  units: [
    {
      id: 1,
      unit_index: 0,
      live_id: 0,
      name: 'AMS 1',
      humidity: null,
      slots: [
        { id: 11, slot_index: 0, label: 'A1', spool: null, printer_tray: { type: 'PETG', color: '#000000' } },
        { id: 12, slot_index: 1, label: 'A2', spool: null, printer_tray: null }
      ]
    }
  ]
};

describe('loadedSpools', () => {
  it('gives each slot what the printer last said, and live trays over it', () => {
    expect(loadedSpools(loads).map((s) => [s.label, s.tray])).toEqual([
      ['A1', { type: 'PETG', color: '#000000' }],
      ['A2', null]
    ]);
    const live = {
      connected: true,
      ams: [{ id: 0, humidity: null, humidityLevel: null, temperature: null, trays: [null, { type: 'PLA', name: 'PLA Basic', color: '#00AE42', remain: 80 }] }],
      external: { type: 'TPU', color: '#ffffff' }
    } as unknown as PrinterLive;
    expect(loadedSpools(loads, live).map((s) => [s.label, s.tray?.type ?? null])).toEqual([
      ['A1', 'PETG'],
      ['A2', 'PLA'],
      ['Holder', 'TPU']
    ]);
  });
});
