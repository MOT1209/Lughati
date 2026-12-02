import { withTimeout } from './async';

describe('withTimeout', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('passes a value through and turns a rejection into null', async () => {
    await expect(withTimeout(Promise.resolve(7), 100)).resolves.toBe(7);
    await expect(withTimeout(Promise.reject(new Error('x')), 100)).resolves.toBeNull();
  });

  it('gives up with null once the time is over', async () => {
    const result = withTimeout(new Promise(() => {}), 100);
    jest.advanceTimersByTime(100);
    await expect(result).resolves.toBeNull();
  });
});
