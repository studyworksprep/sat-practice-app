import assert from 'node:assert/strict';
import test from 'node:test';
import { readSessionUser } from './session-user.ts';

type Auth = { getUser?: () => unknown; getClaims?: () => unknown };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const client = (auth: Auth) => ({ auth } as any);
const never = () => assert.fail('the other check must not be called');

test('local: reads the user from the token and never calls the auth server', async () => {
  const { user, error } = await readSessionUser(client({
    getUser: never,
    getClaims: async () => ({
      data: { claims: { sub: 'u1', email: 'a@example.test', app_metadata: { role: 'teacher', is_demo: true }, user_metadata: { n: 1 } } },
      error: null,
    }),
  }), 'local');
  assert.equal(error, null);
  assert.deepEqual(user, {
    id: 'u1', email: 'a@example.test', app_metadata: { role: 'teacher', is_demo: true }, user_metadata: { n: 1 },
  });
});

test('local: no session is signed out, without an error', async () => {
  const result = await readSessionUser(client({ getUser: never, getClaims: async () => ({ data: null, error: null }) }), 'local');
  assert.deepEqual(result, { user: null, error: null });
});

test('local: a failed check is signed out and keeps the error for the caller to classify', async () => {
  const unreachable = { name: 'AuthRetryableFetchError', message: 'fetch failed' };
  const result = await readSessionUser(client({ getUser: never, getClaims: async () => ({ data: null, error: unreachable }) }), 'local');
  assert.deepEqual(result, { user: null, error: unreachable });
});

test('local: a token without a subject is signed out; missing metadata reads as empty', async () => {
  const noSub = await readSessionUser(client({ getClaims: async () => ({ data: { claims: { email: 'x@example.test' } }, error: null }) }), 'local');
  assert.equal(noSub.user, null);
  const bare = await readSessionUser(client({ getClaims: async () => ({ data: { claims: { sub: 'u2' } }, error: null }) }), 'local');
  assert.deepEqual(bare.user, { id: 'u2', email: null, app_metadata: {}, user_metadata: {} });
});

test('live: asks the auth server and never trusts the token alone', async () => {
  const { user } = await readSessionUser(client({
    getClaims: never,
    getUser: async () => ({ data: { user: { id: 'u1', email: 'a@example.test', app_metadata: { role: 'admin' }, user_metadata: {}, created_at: 'x' } }, error: null }),
  }), 'live');
  assert.deepEqual(user, { id: 'u1', email: 'a@example.test', app_metadata: { role: 'admin' }, user_metadata: {} });
  const revoked = { name: 'AuthApiError', message: 'session not found' };
  const out = await readSessionUser(client({ getClaims: never, getUser: async () => ({ data: { user: null }, error: revoked }) }), 'live');
  assert.deepEqual(out, { user: null, error: revoked });
});
