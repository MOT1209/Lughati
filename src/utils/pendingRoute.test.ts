import { appPathFrom, createPendingRoute } from './pendingRoute';

describe('appPathFrom', () => {
  it('strips the base path and keeps protected in-app paths', () => {
    expect(appPathFrom('/app/learn', '/app')).toBe('/learn');
    expect(appPathFrom('/app/lesson/de-a1-3/', '/app')).toBe('/lesson/de-a1-3');
    expect(appPathFrom('/learn', '')).toBe('/learn');
  });
  it('ignores the start page, sign-in pages, other sites and unsafe paths', () => {
    expect(appPathFrom('/app/whiteboard/wb-1', '/app')).toBe('/whiteboard/wb-1');
    for (const p of ['/app', '/app/', '/app/login', '/app/register', '/app/onboarding', '/app/setup-languages', '/app/no-such-page', '/app/homework', '/other/learn', '/app//evil.com', '/app/lesson/../x', '/app/x:y']) {
      expect(appPathFrom(p, '/app')).toBeNull();
    }
  });
});

describe('pendingRoute', () => {
  it('sends a signed-out visitor to the page they opened after they sign in, once', () => {
    const r = createPendingRoute();
    r.captureInitial('/learn');
    expect(r.peek({ hasSession: false, hasLanguageProfile: false })).toBeNull(); // to login
    expect(r.peek({ hasSession: true, hasLanguageProfile: false })).toBeNull(); // language setup first
    expect(r.peek({ hasSession: true, hasLanguageProfile: true })).toBe('/learn');
    expect(r.peek({ hasSession: true, hasLanguageProfile: true })).toBe('/learn'); // repeated renders agree
    r.clear();
    expect(r.peek({ hasSession: true, hasLanguageProfile: true })).toBeNull();
  });
  it('never redirects a visitor who was already signed in', () => {
    const r = createPendingRoute();
    r.captureInitial('/learn');
    expect(r.peek({ hasSession: true, hasLanguageProfile: true })).toBeNull();
    expect(r.peek({ hasSession: false, hasLanguageProfile: false })).toBeNull();
    expect(r.peek({ hasSession: true, hasLanguageProfile: true })).toBeNull();
  });
});

describe('pendingRoute.isPending', () => {
  it('is true only for the captured address until the splash handled it', () => {
    const r = createPendingRoute();
    r.captureInitial('/learn');
    expect(r.isPending('/learn')).toBe(true);
    expect(r.isPending('/review')).toBe(false);
    r.peek({ hasSession: false, hasLanguageProfile: false });
    expect(r.isPending('/learn')).toBe(false);
  });
});

describe('pendingRoute lazy capture', () => {
  it('reads the opening address on first use only', () => {
    const read = jest.fn(() => '/review');
    const r = createPendingRoute(read);
    expect(read).not.toHaveBeenCalled();
    expect(r.isPending('/review')).toBe(true);
    r.isPending('/review');
    expect(read).toHaveBeenCalledTimes(1);
  });
});
