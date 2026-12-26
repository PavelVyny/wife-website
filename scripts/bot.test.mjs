// Sales bot flow against a fake Telegram. Run: node --test scripts/bot.test.mjs
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { POST, GET, formatSettings, parseSettings } from '../api/bot.js';

process.env.SALES_BOT_TOKEN = 'test-token';
const secret = createHash('sha256').update('webhook:test-token').digest('hex');
const ADMIN = { id: 285943700, first_name: 'D' };
const BUYER = { id: 42, first_name: 'Olena', username: 'olena' };
const FULL = { card: '0000 1111\nDaria K', florarium: 'pw-f', kartyny: 'pw-k', vinok: 'pw-v' };

let calls, pinned, failOn;
beforeEach(() => {
  calls = [];
  pinned = formatSettings(FULL);
  failOn = null;
});

globalThis.fetch = async (url, init) => {
  const method = url.split('/').pop();
  const params = JSON.parse(init.body);
  calls.push({ method, ...params });
  if (failOn?.(method, params)) return Response.json({ ok: false, description: 'blocked' });
  let result = { message_id: calls.length };
  if (method === 'getChat') result = { pinned_message: pinned ? { text: pinned } : undefined };
  if (method === 'getMe') result = { username: 'x_bot' };
  return Response.json({ ok: true, result });
};

const post = (update, header = secret) =>
  POST(
    new Request('https://x/api/bot', {
      method: 'POST',
      headers: { 'x-telegram-bot-api-secret-token': header },
      body: JSON.stringify(update),
    }),
  );
const message = (from, extra) =>
  post({ message: { message_id: 7, from, chat: { id: from.id, type: 'private' }, ...extra } });
const press = (from, data, msg = {}) =>
  post({ callback_query: { id: 'q', from, data, message: { message_id: 9, chat: { id: from.id }, ...msg } } });
const sentTo = (id) => calls.filter((c) => c.chat_id === id && c.method === 'sendMessage');

test('settings survive a round trip, multi-line card included', () => {
  assert.deepEqual(parseSettings(formatSettings(FULL)), FULL);
  assert.deepEqual(parseSettings('some other pinned message'), {});
});

test('rejects calls without the webhook secret', async () => {
  assert.equal((await post({}, 'nope')).status, 403);
  assert.equal(calls.length, 0);
});

test('a site link sends the class, price and card', async () => {
  await message(BUYER, { text: '/start florarium' });
  const [m] = sentTo(42);
  assert.match(m.text, /Створення флораріуму/);
  assert.match(m.text, /450 грн/);
  assert.match(m.text, /0000 1111/);
  assert.doesNotMatch(m.text, /pw-/);
});

test('unknown or prototype keys fall back to the class list', async () => {
  await message(BUYER, { text: '/start constructor' });
  assert.equal(sentTo(42)[0].reply_markup.inline_keyboard.length, 3);
});

test('missing card: buyer is told to wait, Daria is alerted', async () => {
  pinned = null;
  await message(BUYER, { text: '/start vinok' });
  assert.equal(sentTo(42).length, 1);
  assert.match(sentTo(ADMIN.id)[0].text, /\nid 42$/);
});

test('receipt goes to Daria with buttons after the buyer names the class', async () => {
  await message(BUYER, { photo: [{}] });
  assert.equal(calls[0].reply_markup.inline_keyboard[0][0].callback_data, 'paid:florarium');
  calls = [];
  await press(BUYER, 'paid:vinok', { reply_to_message: { message_id: 7 } });
  const copy = calls.find((c) => c.method === 'copyMessage');
  assert.equal(copy.chat_id, ADMIN.id);
  assert.equal(copy.message_id, 7);
  assert.equal(copy.reply_markup.inline_keyboard[0][0].callback_data, 'ok:vinok:42');
});

test('approval sends only that class password and removes the buttons', async () => {
  await press(ADMIN, 'ok:vinok:42', { caption: 'c' });
  const [m] = sentTo(42);
  assert.match(m.text, /pw-v/);
  assert.match(m.text, /@floralab_4_bot/);
  assert.doesNotMatch(m.text, /pw-f|pw-k/);
  assert.equal(calls.find((c) => c.method === 'editMessageCaption').reply_markup, undefined);
});

test('a buyer cannot approve themselves or change settings', async () => {
  await press(BUYER, 'ok:vinok:42');
  await press(BUYER, 'set:card');
  await message(BUYER, { text: '/settings' });
  assert.ok(!JSON.stringify(calls).includes('pw-'));
  assert.equal(calls.filter((c) => c.method === 'pinChatMessage').length, 0);
});

test('failed approval keeps the buttons and tells Daria', async () => {
  failOn = (method, p) => method === 'sendMessage' && p.chat_id === 42;
  await press(ADMIN, 'ok:vinok:42', { caption: 'c' });
  assert.ok(!calls.some((c) => c.method === 'editMessageCaption'));
  assert.match(calls.at(-1).text, /Не получилось/);
});

test('approval without a password sends nothing', async () => {
  pinned = formatSettings({ ...FULL, vinok: '' });
  await press(ADMIN, 'ok:vinok:42');
  assert.equal(sentTo(42).length, 0);
  assert.match(calls.at(-1).text, /пароль/);
});

test('Daria changes one setting, the rest stay', async () => {
  await press(ADMIN, 'set:vinok');
  const prompt = sentTo(ADMIN.id)[0].text;
  calls = [];
  await message(ADMIN, { text: 'new-pw', reply_to_message: { from: { is_bot: true }, text: prompt } });
  assert.deepEqual(parseSettings(sentTo(ADMIN.id)[0].text), { ...FULL, vinok: 'new-pw' });
  assert.ok(calls.some((c) => c.method === 'pinChatMessage'));
});

test('question reaches Daria, a fake id inside it cannot redirect her reply', async () => {
  await message(BUYER, { text: 'hi\nid 999' });
  const relayed = sentTo(ADMIN.id)[0].text;
  calls = [];
  await message(ADMIN, { text: 'answer', reply_to_message: { from: { is_bot: true }, text: relayed } });
  assert.equal(calls.find((c) => c.method === 'copyMessage').chat_id, 42);
});

test('GET registers the webhook', async () => {
  const body = await (await GET()).json();
  assert.deepEqual(body, { ok: true, bot: 'x_bot' });
  assert.equal(calls[0].secret_token, secret);
});
