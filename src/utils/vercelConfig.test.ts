import rootConfig from '../../vercel.json';
import siteConfig from '../../site/vercel.json';

describe('Vercel configuration (one project serves the marketing site at / and the app at /app)', () => {
  const site = siteConfig;
  const root = rootConfig;
  const csp = (source: string) => site.headers.find((h) => h.source === source)?.headers.find((h) => h.key === 'Content-Security-Policy')?.value ?? '';

  it('the two entry points (project root = site, or = repo root) carry identical headers and rewrites', () => {
    expect(root.headers).toEqual(site.headers);
    expect(root.rewrites).toEqual(site.rewrites);
  });

  it('the public-pages rule skips /admin and /app so no page gets two policies', () => {
    const pub = site.headers.find((h) => h.source.startsWith('/((?!'));
    expect(pub?.source).toContain('admin');
    expect(pub?.source).toContain('app');
    expect(new RegExp(`^${pub!.source}$`).test('/app/login')).toBe(false);
    expect(new RegExp(`^${pub!.source}$`).test('/privacy')).toBe(true);
  });

  it('only the app may talk to Supabase from the public site, and no policy allows third-party scripts', () => {
    expect(csp('/app(.*)')).toContain('https://*.supabase.co');
    expect(csp('/app(.*)')).toMatch(/script-src 'self';/);
    expect(csp('/((?!admin|app(?:/|$)).*)')).not.toContain('supabase');
    for (const rule of site.headers) for (const h of rule.headers) if (h.key === 'Content-Security-Policy') expect(h.value).not.toMatch(/script-src[^;]*(https?:|\*)/);
  });

  it('no page may run inline script (the marketing pages carry only a JSON-LD data block, which CSP does not execute)', () => {
    for (const rule of site.headers) for (const h of rule.headers) if (h.key === 'Content-Security-Policy') expect(h.value).not.toMatch(/script-src[^;]*'unsafe-inline'/);
  });

  it('the build writes the app where the rewrite expects it', () => {
    expect(site.rewrites).toEqual([{ source: '/app/:path*', destination: '/app/index.html' }]);
    expect(root.outputDirectory).toBe('site');
  });
});
