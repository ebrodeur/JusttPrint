import { describe, expect, it } from 'vitest';
import { DEFAULT_CLICKS, parseClickPref, waitsForDouble } from './clickPref';

describe('parseClickPref', () => {
  it('reads the saved JSON and fills what is missing or unknown with the default', () => {
    expect(parseClickPref('{"single":"details","double":"none"}')).toEqual({ single: 'details', double: 'none' });
    expect(parseClickPref('{"single":"view"}')).toEqual({ single: 'view', double: DEFAULT_CLICKS.double });
    expect(parseClickPref({ single: 'explode', double: 'select' })).toEqual({ single: DEFAULT_CLICKS.single, double: 'select' });
    expect(parseClickPref(null)).toEqual(DEFAULT_CLICKS);
    expect(parseClickPref('not json')).toEqual(DEFAULT_CLICKS);
  });
});

describe('waitsForDouble', () => {
  it('waits only when a click leaves the grid and a double-click does something else', () => {
    expect(waitsForDouble({ single: 'select', double: 'view' })).toBe(false);
    expect(waitsForDouble({ single: 'details', double: 'view' })).toBe(true);
    expect(waitsForDouble({ single: 'view', double: 'select' })).toBe(true);
    expect(waitsForDouble({ single: 'details', double: 'none' })).toBe(false);
    expect(waitsForDouble({ single: 'view', double: 'view' })).toBe(false);
    expect(waitsForDouble({ single: 'none', double: 'view' })).toBe(false);
  });
});
