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
});
