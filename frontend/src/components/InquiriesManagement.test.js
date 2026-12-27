import React from 'react';
import { AuthApiError, AuthRetryableFetchError, AuthSessionMissingError, AuthUnknownError } from '@supabase/supabase-js';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { InquiriesList, loadError } from './InquiriesManagement';
import api from '../services/api';
import { supabase } from '../services/supabase';

const render = (props) => renderToStaticMarkup(<InquiriesList loading={false} error={null} messages={[]} {...props} />);
const row = { id: 1, name: 'Example Person', email: 'person@example.test', phone: '000-0000', service_type: 'Example subject', message: 'Hello', created_at: '2027-01-10T04:00:00Z' };

describe('inquiries list', () => {
  test('shows each field, in the order given', () => {
    const out = render({ messages: [row, { ...row, id: 2, name: 'Second Person', phone: null, service_type: null }] });
    for (const v of ['2027', 'Example Person', 'person@example.test', '000-0000', 'Example subject', 'Hello']) expect(out).toContain(v);
    expect(out.indexOf('Example Person')).toBeLessThan(out.indexOf('Second Person'));
  });

  test('empty', () => expect(render({})).toContain('No inquiries found'));

  test('a failed load shows the error, not "no inquiries"', () => {
    const out = render({ error: 'Failed to load inquiries' });
    expect(out).toContain('role="alert"');
    expect(out).not.toContain('No inquiries');
  });

  test('says when only the newest 100 are shown', () => {
    const rows = (n) => Array.from({ length: n }, (_, id) => ({ ...row, id }));
    expect(render({ messages: rows(100) })).toContain('Only the newest 100 inquiries are shown. Older ones may exist.');
    expect(render({ messages: rows(99) })).not.toContain('Only the newest');
  });

  test('HTML in a message is shown as text', () => {
    const out = render({ messages: [{ ...row, name: '<b>x</b>', message: '<img src=x onerror=alert(1)>' }] });
    expect(out).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(out).not.toContain('<img');
    expect(out).not.toContain('<b>');
  });
});

// Real api.js and supabase-js query builder; only the session and fetch are replaced.
describe('GET /api/contact-messages', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  const signedIn = (session) => vi.spyOn(supabase.auth, 'getSession').mockResolvedValue({ data: { session } });
  const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const stub = (admins, messages) => {
    const fetch = vi.fn(async (url) => (String(url).includes('/admins') ? reply(admins) : messages()));
    vi.stubGlobal('fetch', fetch);
    return fetch;
  };
  const asked = (fetch) => fetch.mock.calls.map(([u]) => String(u)).filter((u) => u.includes('contact_messages'));

  test('admin gets rows, asked newest first', async () => {
    signedIn({ user: { id: 'a' } });
    const fetch = stub([{ user_id: 'a' }], () => reply([row]));
    expect((await api.get('/api/contact-messages')).data.messages).toEqual([row]);
    expect(asked(fetch)[0]).toContain('order=created_at.desc');
  });

  const admin = { user: { id: 'a' } };
  const failure = async () => loadError(await api.get('/api/contact-messages').then(() => null, (e) => e));

  test.each([
    ['anonymous', null, 'Your session has expired. Please sign in again.'],
    ['ordinary customer', { user: { id: 'c' } }, 'You do not have admin access.'],
  ])('%s is refused without reading messages', async (_name, session, message) => {
    signedIn(session);
    const fetch = stub([], () => reply([]));
    expect(await failure()).toBe(message);
    expect(asked(fetch)).toEqual([]);
  });

  const CONNECT = 'Could not connect. Please try again.';
  const EXPIRED = 'Your session has expired. Please sign in again.';
  const FORBIDDEN = 'You do not have admin access.';
  const GENERAL = 'Failed to load inquiries';
  // [where it fails, what happens there, message]. getSession takes the auth-js error it returns;
  // the two reads take the HTTP status, with 0 for no answer.
  test.each([
    ['getSession', null, EXPIRED],
    ['getSession', new AuthRetryableFetchError('Failed to fetch', 0), CONNECT],
    ['getSession', new AuthRetryableFetchError('Failed to fetch', undefined), CONNECT],
    ['getSession', new AuthRetryableFetchError('unavailable', 500), GENERAL],
    ['getSession', new AuthRetryableFetchError('unavailable', 503), GENERAL],
    ['getSession', new AuthRetryableFetchError('unavailable', 530), GENERAL],
    ['getSession', new AuthApiError('slow down', 429, 'over_request_rate_limit'), GENERAL],
    ['getSession', new AuthApiError('unsupported', 505, undefined), GENERAL],
    ['getSession', new AuthUnknownError('not JSON', new SyntaxError()), GENERAL],
    ['getSession', new AuthApiError('Invalid Refresh Token', 400, 'refresh_token_not_found'), EXPIRED],
    ['getSession', new AuthApiError('refused', 401, undefined), EXPIRED],
    ['getSession', new AuthApiError('refused', 403, undefined), EXPIRED],
    ['getSession', new AuthSessionMissingError(), EXPIRED],
    ...['admins', 'contact_messages'].flatMap((table) =>
      [[0, CONNECT], [401, EXPIRED], [403, FORBIDDEN], [429, GENERAL], [500, GENERAL], [503, GENERAL]].map(([status, message]) => [table, status, message])),
  ])('%s fails with %s', async (where, what, message) => {
    vi.useFakeTimers(); // supabase-js retries some failed GETs with backoff
    vi.spyOn(supabase.auth, 'getSession').mockResolvedValue(where === 'getSession' ? { data: { session: null }, error: what } : { data: { session: admin }, error: null });
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      if (!String(url).includes(`/${where}`)) return reply([{ user_id: 'a' }]);
      if (what === 0) throw new TypeError('Failed to fetch');
      return reply({ code: 'XX000', message: 'refused' }, what);
    }));
    const result = failure();
    await vi.runAllTimersAsync();
    expect(await result).toBe(message);
  });
});
