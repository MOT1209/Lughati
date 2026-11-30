import { Platform } from 'react-native';

import { webRedirectUrl } from './redirect';

describe('webRedirectUrl', () => {
  const g = globalThis as unknown as { window?: { location: { origin: string } } };
  afterEach(() => {
    delete g.window;
    delete process.env.EXPO_BASE_URL;
    jest.restoreAllMocks();
  });

  it('is undefined on native', () => {
    expect(webRedirectUrl('/reset-password')).toBeUndefined();
  });

  it('adds the origin and the base path on web', () => {
    jest.replaceProperty(Platform, 'OS', 'web');
    g.window = { location: { origin: 'https://example.com' } };
    process.env.EXPO_BASE_URL = '/app/';
    expect(webRedirectUrl('/reset-password')).toBe('https://example.com/app/reset-password');
    delete process.env.EXPO_BASE_URL;
    expect(webRedirectUrl('/')).toBe('https://example.com/');
  });
});
