import { describe, expect, it } from 'vitest';
import { ApiError } from '@/lib/api/errors';
import { meQueryKey } from '@/lib/session';
import { makeQueryClient, sessionEnded } from './providers';

const signedIn = { id: 'u1', name: 'Sunita' };

async function fail(client: ReturnType<typeof makeQueryClient>, key: string[], err: unknown) {
  await client
    .fetchQuery({ queryKey: key, queryFn: () => Promise.reject(err), retry: false })
    .catch(() => undefined);
}

describe('when the session has ended', () => {
  it('knows an expired session from other errors', () => {
    expect(sessionEnded(new ApiError(401, 'UNAUTHENTICATED', 'no', {}))).toBe(true);
    expect(sessionEnded(new ApiError(401, 'REFRESH_INVALID', 'no', {}))).toBe(true);
    expect(sessionEnded(new ApiError(500, 'INTERNAL', 'boom', {}))).toBe(false);
    expect(sessionEnded(new TypeError('Failed to fetch'))).toBe(false);
  });

  it('marks the person signed out when any request is refused as unauthenticated', async () => {
    const client = makeQueryClient();
    client.setQueryData(meQueryKey, signedIn);
    await fail(client, ['appointments'], new ApiError(401, 'UNAUTHENTICATED', 'no', {}));
    expect(client.getQueryData(meQueryKey)).toBeNull();
  });

  it('keeps the person signed in when the server is down or errors', async () => {
    const client = makeQueryClient();
    client.setQueryData(meQueryKey, signedIn);
    await fail(client, ['appointments'], new TypeError('Failed to fetch'));
    await fail(client, ['records'], new ApiError(500, 'INTERNAL', 'boom', {}));
    expect(client.getQueryData(meQueryKey)).toEqual(signedIn);
  });

  it('does not loop: the session check itself failing is left to its own handling', async () => {
    const client = makeQueryClient();
    client.setQueryData(meQueryKey, signedIn);
    await fail(client, [...meQueryKey], new ApiError(401, 'UNAUTHENTICATED', 'no', {}));
    expect(client.getQueryData(meQueryKey)).toEqual(signedIn);
  });
});
