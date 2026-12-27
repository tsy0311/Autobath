// Supabase-backed replacement for the old Express API.
// Pages still call api.get/post/put/delete('/api/...') and read `response.data`,
// so the routing table below maps each old route onto Supabase queries.
// Access control lives in the database (Row Level Security), not here.
import { supabase, PRODUCT_BUCKET, PROOF_BUCKET } from './supabase';
import { isBookableDate } from '../utils/bookingWindow';

// ---------- helpers ----------
const fail = (status, message) => {
  const err = new Error(message);
  err.response = { status, data: { success: false, error: message, message } };
  throw err;
};

const dbFail = (error, fallback = 'Request failed') => {
  const msg = error?.message || fallback;
  // P0001 = our own RAISE EXCEPTION (slot taken, closed day, bad order data)
  const status = error?.code === 'P0001' ? (/slot/i.test(msg) ? 409 : 400) : error?.code === '42501' ? 403 : 400;
  fail(status, msg);
};

// Only a 4xx carrying a database code proves the write was refused. Anything else (no answer, gateway or
// server failure) may have committed, so it is thrown without a response: callers read that as unknown.
const writeFail = (error, status, fallback) => {
  const refused = status >= 400 && status < 500 && /^(PGRST\w+|[0-9A-Z]{5})$/.test(error.code);
  if (!refused) throw Object.assign(new Error(error.message || fallback), { httpStatus: status });
  dbFail(error, fallback);
};

const must = ({ data, error }, fallback) => {
  if (error) dbFail(error, fallback);
  return data;
};

const num = (v, d = 0) => {
  const n = parseFloat(v);
  return Number.isNaN(n) ? d : n;
};
const int = (v, d = 0) => {
  const n = parseInt(v, 10);
  return Number.isNaN(n) ? d : n;
};

// ---------- booking slot logic (ported from the old server) ----------
const BUSINESS_DAYS = [0, 1, 3, 4, 5, 6]; // closed on Tuesday
const CLOSE_HOUR = 1;
const BOOKING_START_HOUR = 10;
const SLOT_INTERVAL = 30;
const BUFFER_TIME = 15;

const toMin = (t) => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};
const addMin = (t, mins) => {
  const total = toMin(t) + mins;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};

function generateDailySlots(dateStr, duration = 60) {
  const day = new Date(`${dateStr}T00:00:00`).getDay();
  if (!BUSINESS_DAYS.includes(day)) return [];
  const slots = [];
  for (let h = 0; h < CLOSE_HOUR; h++) {
    for (let m = 0; m < 60; m += SLOT_INTERVAL) {
      const t = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
      if (toMin(addMin(t, duration)) <= CLOSE_HOUR * 60) slots.push(t);
    }
  }
  for (let h = BOOKING_START_HOUR; h < 24; h++) {
    for (let m = 0; m < 60; m += SLOT_INTERVAL) {
      const t = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
      if (toMin(addMin(t, duration)) <= 24 * 60) slots.push(t);
    }
  }
  return slots;
}

function conflictWith(startTime, duration, existing) {
  const s = toMin(startTime);
  const e = s + duration;
  for (const b of existing) {
    const bs = toMin(b.time_slot);
    const be = bs + (b.duration_minutes || 60);
    if (
      (s >= bs && s < be + BUFFER_TIME) ||
      (e > bs && e <= be) ||
      (s <= bs && e >= be) ||
      (bs <= s && be >= e) ||
      (e > bs - BUFFER_TIME && e <= bs)
    ) {
      return b;
    }
  }
  return null;
}

const isoDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '');

// ---------- auth ----------
async function currentAdmin() {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) return null;
  const { data } = await supabase.from('admins').select('user_id').eq('user_id', session.user.id).maybeSingle();
  return data ? session : null;
}

// ---------- products ----------
const withFallbackImage = (p, images) =>
  images.length === 0 && p.image_url
    ? [{ id: `fallback-${p.id}`, product_id: p.id, image_url: p.image_url, alt_text: null, sort_order: 0, is_primary: true }]
    : images;

const shapeProduct = (p) => {
  const images = [...(p.product_images || [])].sort((a, b) => a.sort_order - b.sort_order);
  const colors = [...(p.product_colors || [])].sort((a, b) => a.sort_order - b.sort_order);
  const { product_images, product_colors, ...rest } = p;
  return { ...rest, images: withFallbackImage(p, images), colors };
};

const PRODUCT_SELECT = '*, product_images(*), product_colors(*)';

const productFields = (b) => {
  const out = {};
  if (b.name !== undefined) out.name = String(b.name).trim();
  if (b.description !== undefined) out.description = b.description;
  if (b.price !== undefined) out.price = num(b.price);
  if (b.image_url !== undefined) out.image_url = b.image_url || null;
  if (b.category !== undefined) out.category = b.category || null;
  if (b.brand !== undefined) out.brand = b.brand || null;
  if (b.stock !== undefined) out.stock = int(b.stock);
  if (b.shopee_url !== undefined) out.shopee_url = b.shopee_url || null;
  if (b.is_active !== undefined) out.is_active = !!b.is_active;
  return out;
};

// ---------- uploads ----------
async function upload(formData) {
  const file = formData.get('image');
  if (!file) fail(400, 'No file uploaded');
  if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type) && file.type !== 'application/pdf') fail(400, 'Unsupported file type');
  if (file.size > 5 * 1024 * 1024) fail(400, 'File too large (max 5 MB)');
  const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5) || 'jpg';
  const name = `${crypto.randomUUID()}.${ext}`;

  if (await currentAdmin()) {
    const { error } = await supabase.storage.from(PRODUCT_BUCKET).upload(name, file, { contentType: file.type });
    if (error) dbFail(error, 'Upload failed');
    const { data } = supabase.storage.from(PRODUCT_BUCKET).getPublicUrl(name);
    return { success: true, url: data.publicUrl, path: data.publicUrl };
  }
  // Customers upload payment proof to a private bucket; only the admin can read it.
  const path = `proofs/${name}`;
  const { error } = await supabase.storage.from(PROOF_BUCKET).upload(path, file, { contentType: file.type });
  if (error) dbFail(error, 'Upload failed');
  return { success: true, url: path, path };
}

async function signProof(url) {
  if (!url || /^https?:\/\//.test(url)) return url;
  const { data } = await supabase.storage.from(PROOF_BUCKET).createSignedUrl(url, 3600);
  return data?.signedUrl || url;
}

// ---------- orders ----------
const ORDER_ITEMS_SELECT = '*, order_items(*, products(name, brand, image_url, description))';

async function shapeOrder(o) {
  const items = (o.order_items || []).map((it) => ({
    quantity: it.quantity,
    price: it.price,
    variant_id: it.variant_id,
    variant_name: it.variant_name,
    variant_price_adjustment: it.variant_price_adjustment,
    product_id: it.product_id,
    product_name: it.products?.name,
    name: it.products?.name,
    description: it.products?.description,
    brand: it.products?.brand,
    image_url: it.products?.image_url,
    images: [],
  }));
  const { order_items, ...rest } = o;
  return { ...rest, payment_proof_url: await signProof(o.payment_proof_url), items };
}

// ---------- route table ----------
const routes = [];
const on = (method, pattern, handler) => {
  const keys = [];
  const re = new RegExp(
    `^${pattern.replace(/:([a-zA-Z]+)/g, (_, k) => {
      keys.push(k);
      return '([^/]+)';
    })}/?$`
  );
  routes.push({ method, re, keys, handler });
};

// auth
on('GET', '/api/auth/verify', async () => {
  const s = await currentAdmin();
  if (!s) fail(401, 'Not authenticated');
  return { success: true, user: { id: s.user.id, username: s.user.email, email: s.user.email, role: 'admin' } };
});
on('POST', '/api/auth/login', async ({ body }) => {
  const email = String(body?.username || '').trim();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password: body?.password || '' });
  if (error) fail(401, 'Invalid email or password');
  const s = await currentAdmin();
  if (!s) {
    await supabase.auth.signOut();
    fail(403, 'This account is not an admin');
  }
  return { success: true, token: data.session.access_token, user: { id: data.user.id, username: data.user.email, email: data.user.email, role: 'admin' } };
});
on('POST', '/api/auth/logout', async () => {
  await supabase.auth.signOut();
  return { success: true };
});
on('POST', '/api/auth/change-password', async ({ body }) => {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) fail(401, 'Not authenticated');
  if (!body?.newPassword || body.newPassword.length < 12) fail(400, 'New password must be at least 12 characters');
  const check = await supabase.auth.signInWithPassword({ email: session.user.email, password: body.currentPassword || '' });
  if (check.error) fail(400, 'Current password is incorrect');
  const { error } = await supabase.auth.updateUser({ password: body.newPassword });
  if (error) dbFail(error, 'Failed to change password');
  return { success: true, message: 'Password changed' };
});

// products (public read)
on('GET', '/api/products', async () => {
  const rows = must(await supabase.from('products').select(PRODUCT_SELECT).order('id'), 'Failed to fetch products');
  return { success: true, products: rows.map(shapeProduct) };
});
on('GET', '/api/products/brands/list', async () => {
  const rows = must(await supabase.from('products').select('brand').not('brand', 'is', null), 'Failed to fetch brands');
  return { success: true, brands: [...new Set(rows.map((r) => r.brand))].sort() };
});
on('GET', '/api/products/categories', async () => {
  const rows = must(await supabase.from('products').select('category').not('category', 'is', null), 'Failed to fetch categories');
  return { success: true, categories: [...new Set(rows.map((r) => r.category))].sort() };
});
on('GET', '/api/products/:id', async ({ params }) => {
  const row = must(await supabase.from('products').select(PRODUCT_SELECT).eq('id', int(params.id)).maybeSingle(), 'Failed to fetch product');
  if (!row) fail(404, 'No product found with the given ID');
  return { success: true, product: shapeProduct(row) };
});
// products (admin write, enforced by RLS)
on('POST', '/api/products', async ({ body }) => {
  if (!body?.name || !body?.brand) fail(400, 'Name and brand are required');
  const f = productFields(body);
  if (f.price === undefined || f.price < 0) fail(400, 'Price must be a non-negative number');
  const row = must(await supabase.from('products').insert(f).select('id').single(), 'Failed to save product');
  return { success: true, message: 'Product created successfully', productId: row.id };
});
on('PUT', '/api/products/:id', async ({ params, body }) => {
  const f = productFields(body || {});
  if (f.price !== undefined && f.price < 0) fail(400, 'Price must be a non-negative number');
  const rows = must(await supabase.from('products').update(f).eq('id', int(params.id)).select('id'), 'Failed to update product');
  if (!rows.length) fail(404, 'No product found (or not allowed)');
  return { success: true, message: 'Product updated successfully' };
});
on('DELETE', '/api/products/images/:imageId', async ({ params }) => {
  const rows = must(await supabase.from('product_images').delete().eq('id', int(params.imageId)).select('id'), 'Failed to delete image');
  if (!rows.length) fail(404, 'Image not found');
  return { success: true, message: 'Image deleted successfully' };
});
on('DELETE', '/api/products/:id/colors/:variantId', async ({ params }) => {
  const rows = must(await supabase.from('product_colors').delete().eq('id', int(params.variantId)).select('id'), 'Failed to delete variant');
  if (!rows.length) fail(404, 'Variant not found');
  return { success: true, message: 'Variant deleted successfully' };
});
on('DELETE', '/api/products/:id', async ({ params }) => {
  const rows = must(await supabase.from('products').delete().eq('id', int(params.id)).select('id'), 'Failed to delete product');
  if (!rows.length) fail(404, 'No product found (or not allowed)');
  return { success: true, message: 'Product deleted' };
});
on('POST', '/api/products/:id/images', async ({ params, body }) => {
  if (!body?.image_url) fail(400, 'Image URL is required');
  const row = must(
    await supabase
      .from('product_images')
      .insert({
        product_id: int(params.id),
        image_url: body.image_url,
        alt_text: body.alt_text || null,
        sort_order: int(body.sort_order),
        is_primary: !!body.is_primary,
      })
      .select('id')
      .single(),
    'Failed to save image'
  );
  return { success: true, message: 'Image added successfully', imageId: row.id };
});
on('POST', '/api/products/:id/colors', async ({ params, body }) => {
  if (!body?.color_name) fail(400, 'Color name is required');
  const row = must(
    await supabase
      .from('product_colors')
      .insert({
        product_id: int(params.id),
        color_name: body.color_name,
        color_code: body.color_code || null,
        color_image_url: body.color_image_url || null,
        price_adjustment: num(body.price_adjustment),
        stock: int(body.stock),
        is_available: body.is_available !== false,
        sort_order: int(body.sort_order),
      })
      .select('id')
      .single(),
    'Failed to add variant'
  );
  return { success: true, message: 'Variant added successfully', variantId: row.id };
});

// services and packages
on('GET', '/api/services', async () => {
  const rows = must(await supabase.from('services').select('*').order('category').order('name'), 'Failed to fetch services');
  return { success: true, services: rows };
});
on('GET', '/api/service-packages', async () => {
  const rows = must(
    await supabase.from('service_packages').select('*').order('is_popular', { ascending: false }).order('vehicle_type').order('name'),
    'Failed to fetch service packages'
  );
  return { success: true, packages: rows };
});
on('GET', '/api/product-bundles', async () => {
  const rows = must(await supabase.from('product_bundles').select('*').order('id'), 'Failed to fetch bundles');
  return { success: true, bundles: rows };
});

// bookings
on('GET', '/api/bookings/availability', async ({ query }) => {
  const { date } = query;
  if (!isoDate(date)) fail(400, 'Use YYYY-MM-DD');
  if (!isBookableDate(date)) fail(400, 'Book from today up to 60 days ahead');
  const duration = int(query.duration, 60) || 60;
  const all = generateDailySlots(date, duration);
  if (!all.length) return { success: true, date, slots: [], closed: true, message: 'Closed on this day' };

  const rows = must(await supabase.rpc('booked_slots', { p_date: date }), 'Failed to load availability');
  const slots = [];
  const unavailableSlots = [];
  all.forEach((t) => {
    const c = conflictWith(t, duration, rows);
    if (!c) slots.push(t);
    else
      unavailableSlots.push({
        time: t,
        reason: 'Overlaps with existing booking',
        conflictingBooking: { time: c.time_slot, duration: c.duration_minutes, endTime: addMin(c.time_slot, c.duration_minutes) },
      });
  });
  const daytime = query.requiresDaytime === 'true';
  const final = daytime ? slots.filter((t) => toMin(t) / 60 <= 24 - duration / 60 - 2) : slots;
  return {
    success: true,
    date,
    slots: final,
    unavailableSlots,
    existingBookings: rows.map((b) => ({ time: b.time_slot, duration: b.duration_minutes, service: null, endTime: addMin(b.time_slot, b.duration_minutes) })),
    closed: false,
    duration,
    bufferTime: BUFFER_TIME,
  };
});
on('GET', '/api/bookings/quick/:token', async () => fail(400, 'Quick booking links are no longer supported. Please use the booking page.'));
on('POST', '/api/bookings/quick', async () => fail(400, 'Quick booking links are no longer supported. Please use the booking page.'));
on('POST', '/api/bookings', async ({ body }) => {
  const b = body || {};
  if (!b.name || !b.email || !b.date || !b.timeSlot) fail(400, 'name, email, date and timeSlot are required');
  if (!isoDate(b.date)) fail(400, 'Use YYYY-MM-DD');
  if (!isBookableDate(b.date)) fail(400, 'Book from today up to 60 days ahead');
  const duration = int(b.duration, 60) || 60;
  if (!generateDailySlots(b.date, duration).includes(b.timeSlot)) fail(400, 'Outside business hours or closed');
  const { error, status } = await supabase.from('bookings').insert({
    customer_name: b.name,
    customer_email: b.email,
    customer_phone: b.phone || null,
    service_name: b.service || null,
    date: b.date,
    time_slot: b.timeSlot,
    notes: b.notes || null,
    vehicle_type: b.vehicleType || null,
    service_type: b.serviceType || 'package',
    package_id: b.packageId || null,
    service_id: b.serviceId || null,
    duration_minutes: duration,
    status: 'pending',
  });
  if (error) writeFail(error, status, 'Failed to create booking');
  return { success: true, message: 'Booking created' };
});
on('GET', '/api/bookings', async () => {
  const rows = must(await supabase.from('bookings').select('*').order('date', { ascending: false }).order('time_slot', { ascending: false }), 'Failed to fetch bookings');
  return { success: true, bookings: rows.map((b) => b.status === 'pending' && b.expires_at && Date.parse(b.expires_at) <= Date.now() ? { ...b, status: 'cancelled' } : b) };
});
on('PUT', '/api/bookings/:id', async ({ params, body }) => {
  const status = body?.status;
  if (!['pending', 'confirmed', 'cancelled', 'completed'].includes(status)) fail(400, 'Invalid status');
  const rows = must(await supabase.from('bookings').update({ status }).eq('id', int(params.id)).select('id'), 'Failed to update booking');
  if (!rows.length) fail(404, 'No booking found (or not allowed)');
  return { success: true, message: `Booking status updated to ${status}` };
});

// contact
on('POST', '/api/contact/submit', async ({ body }) => {
  const b = body || {};
  if (!b.name || !b.email || !b.message) fail(400, 'Name, email and message are required');
  const { error } = await supabase.from('contact_messages').insert({
    name: b.name,
    email: b.email,
    phone: b.phone || null,
    service_type: b.service || b.service_type || null,
    message: b.message,
  });
  if (error) dbFail(error, 'Failed to send message');
  return { success: true, message: 'Message sent' };
});

// Row Level Security hides rows from non-admins without an error, so check first:
// a refused load must not look like an empty inbox.
// The error status says why: 0 = no answer, 401 = session expired, 403 = not an admin.
export const INQUIRY_LIMIT = 100;
on('GET', '/api/contact-messages', async () => {
  const { data: { session }, error: authError } = await supabase.auth.getSession();
  if (!session) {
    const { name, status } = authError || {};
    if (name === 'AuthRetryableFetchError' && !status) fail(0, 'Could not connect');
    // AuthUnknownError: the reply was unreadable and its status is lost, so it may not be a refused sign-in.
    if (name === 'AuthUnknownError' || status === 429 || status >= 500) fail(status || 500, 'Failed to fetch inquiries');
    fail(401, 'Session expired');
  }
  const read = ({ data, error, status }) => {
    if (error) fail(status, error.message || 'Failed to fetch inquiries');
    return data;
  };
  if (!read(await supabase.from('admins').select('user_id').eq('user_id', session.user.id).maybeSingle())) fail(403, 'Admin sign-in required');
  const rows = read(
    await supabase.from('contact_messages').select('id, name, email, phone, service_type, message, created_at').order('created_at', { ascending: false }).limit(INQUIRY_LIMIT)
  );
  return { success: true, messages: rows };
});

// orders
on('POST', '/api/orders', async ({ body }) => {
  const b = body || {};
  const c = b.customerInfo || {};
  const items = (b.items || []).map((it) => ({
    product_id: it.productId || it.product_id || it.id,
    quantity: Number(it.quantity) || 1,
    variant_id: it.selectedVariant?.id || null,
  }));
  const res = must(
    await supabase.rpc('create_order', {
      p_name: c.name,
      p_email: c.email,
      p_phone: c.phone || null,
      p_payment_method: b.payment?.method || 'tng',
      p_payment_reference: b.payment?.reference || null,
      p_payment_proof_url: b.payment?.proofUrl || null,
      p_delivery_option: b.deliveryOption || 'collection',
      p_delivery_address: b.address || null,
      p_items: items,
    }),
    'Failed to create order'
  );
  return { success: true, message: 'Order created', order: { id: res.id, total_amount: res.total_amount } };
});
on('GET', '/api/orders', async ({ query }) => {
  let q = supabase.from('orders').select(ORDER_ITEMS_SELECT).order('created_at', { ascending: false }).limit(int(query.limit, 100) || 100);
  if (query.status) q = q.eq('status', query.status);
  const rows = must(await q, 'Failed to fetch orders');
  return { success: true, orders: await Promise.all(rows.map((o) => shapeOrder(o))) };
});
on('GET', '/api/orders/:id', async ({ params }) => {
  const row = must(await supabase.from('orders').select(ORDER_ITEMS_SELECT).eq('id', params.id).maybeSingle(), 'Failed to fetch order');
  if (!row) fail(404, 'No order found with the given ID');
  return { success: true, order: await shapeOrder(row) };
});
on('PUT', '/api/orders/:id/status', async ({ params, body }) => {
  if (!body?.status) fail(400, 'Status is required');
  const rows = must(await supabase.from('orders').update({ status: body.status }).eq('id', params.id).select('id'), 'Failed to update order');
  if (!rows.length) fail(404, 'No order found (or not allowed)');
  return { success: true, message: 'Order status updated' };
});
on('PUT', '/api/orders/:id/verify-payment', async ({ params, body }) => {
  if (typeof body?.verified !== 'boolean') fail(400, 'verified must be a boolean');
  const s = await currentAdmin();
  const patch = {
    payment_verified: body.verified,
    payment_verified_by: body.verifiedBy || s?.user?.email || 'admin',
    payment_verified_at: new Date().toISOString(),
  };
  if (body.verified) patch.status = 'processing';
  const rows = must(await supabase.from('orders').update(patch).eq('id', params.id).select('id'), 'Failed to verify payment');
  if (!rows.length) fail(404, 'No order found (or not allowed)');
  return { success: true, message: 'Payment verification updated' };
});

// customers (admin)
on('GET', '/api/customers', async () => {
  const rows = must(await supabase.from('customers').select('*').order('created_at', { ascending: false }), 'Failed to fetch customers');
  return { success: true, customers: rows };
});
on('GET', '/api/customers/:id/history', async ({ params }) => {
  const cust = must(await supabase.from('customers').select('email').eq('id', int(params.id)).maybeSingle());
  if (!cust) return { success: true, history: [] };
  const rows = must(await supabase.from('bookings').select('*').eq('customer_email', cust.email).order('date', { ascending: false }), 'Failed to fetch history');
  return { success: true, history: rows };
});
on('GET', '/api/customers/:id', async ({ params }) => {
  const row = must(await supabase.from('customers').select('*').eq('id', int(params.id)).maybeSingle(), 'Failed to fetch customer');
  if (!row) fail(404, 'No customer found with the given ID');
  return { success: true, customer: row };
});

// reviews
on('GET', '/api/reviews', async () => {
  const rows = must(
    await supabase.from('reviews').select('*, services(name, category), bookings(service_type, date)').order('created_at', { ascending: false }),
    'Failed to fetch reviews'
  );
  return {
    success: true,
    reviews: rows.map(({ services, bookings, ...r }) => ({
      ...r,
      photos: r.photos || [],
      service_name: services?.name,
      category: services?.category,
      service_type: bookings?.service_type,
      date: bookings?.date,
    })),
  };
});
on('PUT', '/api/reviews/:id/approve', async ({ params, body }) => {
  const rows = must(await supabase.from('reviews').update({ is_approved: !!body?.is_approved }).eq('id', int(params.id)).select('id'), 'Failed to update review');
  if (!rows.length) fail(404, 'No review found (or not allowed)');
  return { success: true };
});

// uploads
on('POST', '/api/upload', async ({ body }) => upload(body));

// ---------- entry points (axios-like) ----------
async function call(method, rawUrl, body, config = {}) {
  const [path, qs] = rawUrl.split('?');
  const query = { ...Object.fromEntries(new URLSearchParams(qs || '')), ...(config.params || {}) };
  for (const r of routes) {
    if (r.method !== method) continue;
    const m = r.re.exec(path);
    if (!m) continue;
    const params = {};
    r.keys.forEach((k, i) => {
      params[k] = decodeURIComponent(m[i + 1]);
    });
    const data = await r.handler({ params, query, body });
    return { data, status: 200 };
  }
  return fail(404, `Unsupported route: ${method} ${path}`);
}

const api = {
  get: (url, config) => call('GET', url, undefined, config),
  post: (url, body, config) => call('POST', url, body, config),
  put: (url, body, config) => call('PUT', url, body, config),
  delete: (url, config) => call('DELETE', url, undefined, config),
};

export default api;
