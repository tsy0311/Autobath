import React from 'react';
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

  test.each([
    [403, '42501', 'You do not have admin access.'],
    [401, 'PGRST303', 'Your session has expired. Please sign in again.'],
    [500, 'XX000', 'Failed to load inquiries'],
  ])('a %i from the database', async (status, code, message) => {
    signedIn(admin);
    stub([{ user_id: 'a' }], () => reply({ code, message: 'refused' }, status));
    expect(await failure()).toBe(message);
  });

  test('a session that could not be refreshed for lack of a network', async () => {
    vi.spyOn(supabase.auth, 'getSession').mockResolvedValue({ data: { session: null }, error: { name: 'AuthRetryableFetchError' } });
    expect(await failure()).toBe('Could not connect. Please try again.');
  });

  // supabase-js retries a failed GET with backoff, hence the fake timers.
  test.each(['admins', 'contact_messages'])('no network while reading %s', async (table) => {
    vi.useFakeTimers();
    signedIn(admin);
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      if (String(url).includes(`/${table}`)) throw new TypeError('Failed to fetch');
      return reply([{ user_id: 'a' }]);
    }));
    const result = failure();
    await vi.runAllTimersAsync();
    expect(await result).toBe('Could not connect. Please try again.');
  });
});
