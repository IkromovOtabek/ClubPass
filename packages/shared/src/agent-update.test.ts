import { describe, expect, it } from 'vitest';
import { compareVersions, isAgentOutdated } from './agent-update';

describe('agent versiyalari', () => {
  it('raqamli solishtiradi', () => {
    expect(compareVersions('0.1.10', '0.1.9')).toBe(1);
    expect(compareVersions('0.1.4', '0.1.4')).toBe(0);
    expect(compareVersions('0.1.4', '0.2.0')).toBe(-1);
    expect(compareVersions('1.0.0.0', '1.0.0')).toBe(0);
  });
  it('eskirganini aniqlaydi', () => {
    expect(isAgentOutdated('0.1.4', '0.1.5')).toBe(true);
    expect(isAgentOutdated(null, '0.1.5')).toBe(true);
    expect(isAgentOutdated('0.1.5', '0.1.5')).toBe(false);
    expect(isAgentOutdated('0.1.4', null)).toBe(false);
  });
});
