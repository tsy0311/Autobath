import React from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { InquiriesList } from './InquiriesManagement';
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

  test.each([
    ['anonymous', null],
    ['ordinary customer', { user: { id: 'c' } }],
  ])('%s is refused without reading messages', async (_name, session) => {
    signedIn(session);
    const fetch = stub([], () => reply([]));
    await expect(api.get('/api/contact-messages')).rejects.toMatchObject({ response: { status: 403 } });
    expect(asked(fetch)).toEqual([]);
  });

  test('a refusal from the database is an error', async () => {
    signedIn({ user: { id: 'a' } });
    stub([{ user_id: 'a' }], () => reply({ code: '42501', message: 'permission denied' }, 403));
    await expect(api.get('/api/contact-messages')).rejects.toMatchObject({ response: { status: 403 } });
  });
});
