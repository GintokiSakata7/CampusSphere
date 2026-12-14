import { describe, expect, it } from 'vitest';
import { app } from './app.js';
import { buildPublicAppUrl } from './modules/notifications/email.js';

describe('CampusSphere API scaffold', () => {
  it('exposes a basic health endpoint', async () => {
    const response = await app.request('/health', {}, { APP_ENV: 'test' });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      data: { status: 'ok', service: 'campussphere-api', environment: 'test' },
    });
  });

  it('uses the versioned API health endpoint', async () => {
    const response = await app.request('/api/v1/health', {}, { APP_ENV: 'test' });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      data: { status: 'ok', version: 'v1' },
    });
  });

  it('returns a consistent not-found envelope', async () => {
    const response = await app.request('/api/v1/missing', {}, { APP_ENV: 'test' });
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'NOT_FOUND' },
    });
  });

  it('rejects unauthenticated requests to protected endpoints with 401 UNAUTHORIZED', async () => {
    for (const url of ['/api/v1/auth/me', '/api/v1/drives', '/api/v1/staff', '/api/v1/students', '/api/v1/platform/overview']) {
      const res = await app.request(url, {}, { APP_ENV: 'test' });
      expect(res.status).toBe(401);
      await expect(res.json()).resolves.toMatchObject({
        error: { code: 'UNAUTHORIZED' },
      });
    }
  });

  it('rejects super_admin portal on public /api/v1/auth/login with 422 VALIDATION_ERROR', async () => {
    const res = await app.request(
      '/api/v1/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'admin@majinstudios.com',
          password: 'Password#2026',
          portal: 'super_admin',
        }),
      },
      { APP_ENV: 'test' }
    );
    expect(res.status).toBe(422);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: 'VALIDATION_ERROR' },
    });
  });

  it('allows exact and Cloudflare Pages preview CORS origins while blocking untrusted origins', async () => {
    const env = {
      APP_ENV: 'production' as const,
      WEB_ORIGIN: 'https://campussphere.pages.dev,https://*.campussphere.pages.dev,http://localhost:5173',
    };

    const prod = await app.request(
      '/api/v1/health',
      { method: 'OPTIONS', headers: { Origin: 'https://campussphere.pages.dev' } },
      env
    );
    expect(prod.headers.get('Access-Control-Allow-Origin')).toBe('https://campussphere.pages.dev');

    const preview = await app.request(
      '/api/v1/health',
      { method: 'OPTIONS', headers: { Origin: 'https://213055fc.campussphere.pages.dev' } },
      env
    );
    expect(preview.headers.get('Access-Control-Allow-Origin')).toBe('https://213055fc.campussphere.pages.dev');

    const local = await app.request(
      '/api/v1/health',
      { method: 'OPTIONS', headers: { Origin: 'http://localhost:5173' } },
      env
    );
    expect(local.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173');

    const evil = await app.request(
      '/api/v1/health',
      { method: 'OPTIONS', headers: { Origin: 'https://evil.example.com' } },
      env
    );
    expect(evil.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  it('uses the first concrete origin from WEB_ORIGIN for activation URLs', () => {
    const url = buildPublicAppUrl(
      { WEB_ORIGIN: 'https://campussphere.pages.dev,https://*.campussphere.pages.dev,http://localhost:5173' },
      '/activate?token=abc'
    );
    expect(url).toBe('https://campussphere.pages.dev/activate?token=abc');
  });

  it('rejects unauthenticated requests to student ATS analyzer with 401', async () => {
    const res = await app.request(
      '/api/v1/students/me/ats-analyze',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: 'pasted_text', resume_text: 'Sample student resume text with TypeScript and SQL.' }),
      },
      { APP_ENV: 'test' }
    );
    expect(res.status).toBe(401);
  });
});
