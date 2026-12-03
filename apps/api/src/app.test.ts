import { describe, expect, it } from 'vitest';
import { app } from './app.js';

describe('CampusBridge API scaffold', () => {
  it('exposes a basic health endpoint', async () => {
    const response = await app.request('/health', {}, { APP_ENV: 'test' });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      data: { status: 'ok', service: 'campusbridge-api', environment: 'test' },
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
});
