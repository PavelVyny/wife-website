// Sales bot for the online classes (Telegram webhook, Vercel function).
//
// Buyer: picks a class -> gets the payment details -> sends the receipt.
// Daria: sees the receipt with buttons -> one tap sends the class bot + password.
//
// There is no database. The payment details and passwords live in a message
// the bot pins in its chat with Daria; everything else fits in button data.
// The only secret in Vercel is SALES_BOT_TOKEN. After setting it, open
// /api/bot once in a browser: that registers the webhook.
import { createHash, timingSafeEqual } from 'node:crypto';
import { CLASSES } from '../src/lib/classes.js';

const ADMIN_ID = 285943700; // Daria
const WEBHOOK_URL = 'https://www.floralabeducation.com.ua/api/bot';

const SETTINGS_TITLE = '⚙️ Настройки бота. Не открепляй это сообщение.';
const FIELDS = {
  card: 'Реквизиты',
  florarium: 'Пароль: флорариум',
  kartyny: 'Пароль: картины',
  vinok: 'Пароль: венок',
};
const PROMPT = 'Пришли ответом на это сообщение новое значение. Поле: ';

const token = () => (process.env.SALES_BOT_TOKEN ?? '').trim();
const webhookSecret = () => createHash('sha256').update(`webhook:${token()}`).digest('hex');
const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function tg(method, params = {}) {
  const res = await fetch(`https://api.telegram.org/bot${token()}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json();
  if (!data.ok) throw Object.assign(new Error(`${method}: ${data.description}`), { fromTelegram: true });
  return data.result;
}

const send = (chat_id, text, extra = {}) =>
  tg('sendMessage', { chat_id, text, link_preview_options: { is_disabled: true }, ...extra });

// --- settings, kept in the pinned message ---

export function formatSettings(values) {
  const parts = Object.entries(FIELDS).map(([key, label]) => `[${label}]\n${values[key] ?? ''}`);
  return `${SETTINGS_TITLE}\n\n${parts.join('\n\n')}`;
}

export function parseSettings(text) {
  const values = {};
  if (!text?.startsWith(SETTINGS_TITLE)) return values;
  let current = null;
  for (const line of text.split('\n')) {
    const field = Object.keys(FIELDS).find((key) => line.trim() === `[${FIELDS[key]}]`);
    if (field) {
      current = field;
      values[current] = '';
    } else if (current) {
      values[current] += `${line}\n`;
    }
  }
  for (const key of Object.keys(values)) values[key] = values[key].trim();
  return values;
}

async function readSettings() {
  const chat = await tg('getChat', { chat_id: ADMIN_ID });
  return parseSettings(chat.pinned_message?.text);
}

async function saveSetting(field, value) {
  const values = { ...(await readSettings()), [field]: value };
  const message = await send(ADMIN_ID, formatSettings(values));
  await tg('unpinAllChatMessages', { chat_id: ADMIN_ID });
  await tg('pinChatMessage', {
    chat_id: ADMIN_ID,
    message_id: message.message_id,
    disable_notification: true,
  });
  return values;
}

async function showAdminMenu() {
  const values = await readSettings();
  const missing = Object.keys(FIELDS).filter((key) => !values[key]);
  const status = missing.length
    ? `Ещё не заполнено: ${missing.map((key) => FIELDS[key]).join(', ')}.`
    : 'Всё заполнено, бот готов продавать.';
  await send(ADMIN_ID, `${status}\n\nЧто изменить?`, {
    reply_markup: {
      inline_keyboard: Object.entries(FIELDS).map(([key, label]) => [
        { text: label, callback_data: `set:${key}` },
      ]),
    },
  });
}

// --- buyer side ---

const classButtons = (action) => ({
  inline_keyboard: Object.entries(CLASSES).map(([key, item]) => [
    { text: item.title, callback_data: `${action}:${key}` },
  ]),
});

const describeUser = (user) => {
  const name = [user.first_name, user.last_name].filter(Boolean).join(' ').replace(/\s+/g, ' ');
  return user.username ? `${name} (@${user.username})` : name;
};

// The buyer id is always the last line, so Daria's reply can be routed back
// and nothing a buyer types can redirect it.
export const buyerIdFrom = (text) => Number(text?.match(/\nid (\d+)$/)?.[1] ?? 0);

const chooseClass = (chatId) =>
  send(chatId, 'Вітаємо у Floralab Education! 🌿\nОберіть майстер-клас:', {
    reply_markup: classButtons('buy'),
  });

async function sendPaymentDetails(user, key) {
  const { title, price } = CLASSES[key];
  const { card } = await readSettings();
  if (!card) {
    await send(user.id, `Дякуємо, що обрали «${title}»! Реквізити для оплати надішлемо сюди трохи пізніше.`);
    await send(
      ADMIN_ID,
      `Покупатель ждёт реквизиты, а они не заполнены. Впиши их: /settings, и ответь на это сообщение реквизитами.\n${describeUser(user)}, «${title}»\nid ${user.id}`,
    );
    return;
  }
  await send(
    user.id,
    `Ви обрали майстер-клас «${escapeHtml(title)}».\nВартість: ${price}\n\nРеквізити для оплати:\n<code>${escapeHtml(card)}</code>\n\nПісля оплати надішліть сюди квитанцію (фото, скриншот або PDF). Ми перевіримо оплату вручну й відкриємо вам доступ.\n\nЯкщо маєте запитання, просто напишіть його тут.`,
    { parse_mode: 'HTML' },
  );
}

async function passReceiptToAdmin(query, key) {
  const receipt = query.message.reply_to_message;
  if (!receipt) {
    await send(query.from.id, 'Не бачу квитанції. Надішліть її, будь ласка, ще раз.');
    return;
  }
  const { title, price } = CLASSES[key];
  await tg('copyMessage', {
    chat_id: ADMIN_ID,
    from_chat_id: query.message.chat.id,
    message_id: receipt.message_id,
    caption: `Квитанция: «${title}», ${price}\n${describeUser(query.from)}\nПроверь, что деньги пришли на карту.\nid ${query.from.id}`,
    reply_markup: {
      inline_keyboard: [
        [{ text: '✅ Открыть доступ', callback_data: `ok:${key}:${query.from.id}` }],
        [{ text: 'Деньги не пришли', callback_data: `no:${key}:${query.from.id}` }],
      ],
    },
  });
  await tg('editMessageText', {
    chat_id: query.message.chat.id,
    message_id: query.message.message_id,
    text: `Дякуємо! Квитанцію за «${title}» отримали. Перевіримо оплату й надішлемо доступ сюди.`,
  });
}

// --- Daria's decision ---

async function decide(query, action, key, buyerId) {
  const { title, bot } = CLASSES[key];
  let note;
  if (action === 'ok') {
    const password = (await readSettings())[key];
    if (!password) return `Сначала впиши пароль этого мастер-класса: /settings`;
    await send(
      buyerId,
      `Дякуємо за оплату! 💚\n\nВаш майстер-клас «${escapeHtml(title)}» чекає тут: @${bot}\nВідкрийте бота, натисніть «Почати» та введіть пароль:\n<code>${escapeHtml(password)}</code>\n\nГарного творчого настрою!`,
      { parse_mode: 'HTML' },
    );
    note = '✅ Доступ отправлен';
  } else {
    await send(
      buyerId,
      `Поки що не бачимо оплати за «${title}». Перевірте, будь ласка, чи пройшов платіж, і напишіть нам сюди.`,
    );
    note = 'Покупателю написано, что оплата не пришла';
  }
  // Keep the decision buttons after "not paid": the money may arrive later.
  await tg('editMessageCaption', {
    chat_id: ADMIN_ID,
    message_id: query.message.message_id,
    caption: `${note}\n${query.message.caption ?? ''}`,
    ...(action === 'no' && { reply_markup: query.message.reply_markup }),
  }).catch((error) => console.error(error.message));
  return note;
}

// --- routing ---

async function onCallback(query) {
  const [action, key, buyerId] = query.data.split(':');
  const isAdmin = query.from.id === ADMIN_ID;
  let notice;
  try {
    if (action === 'set' && isAdmin && Object.hasOwn(FIELDS, key)) {
      await send(ADMIN_ID, `${PROMPT}${FIELDS[key]}`, { reply_markup: { force_reply: true } });
    } else if (Object.hasOwn(CLASSES, key)) {
      if (action === 'buy') await sendPaymentDetails(query.from, key);
      else if (action === 'paid') await passReceiptToAdmin(query, key);
      else if ((action === 'ok' || action === 'no') && isAdmin) {
        notice = await decide(query, action, key, Number(buyerId));
      }
    }
  } catch (error) {
    console.error(error.message);
    notice = isAdmin
      ? 'Не получилось отправить. Попробуй ещё раз.'
      : 'Не вдалося. Спробуйте, будь ласка, ще раз.';
  }
  await tg('answerCallbackQuery', {
    callback_query_id: query.id,
    ...(notice && { text: notice, show_alert: true }),
  });
}

async function onAdminReply(message) {
  const original = message.reply_to_message;
  const prompt = original.text ?? '';
  if (prompt.startsWith(PROMPT)) {
    const field = Object.keys(FIELDS).find((key) => prompt === `${PROMPT}${FIELDS[key]}`);
    if (field && message.text) {
      await saveSetting(field, message.text.trim());
      await showAdminMenu();
    } else {
      await send(ADMIN_ID, 'Нужен обычный текст. Попробуй ещё раз: /settings');
    }
    return true;
  }
  const buyerId = buyerIdFrom(original.text ?? original.caption);
  if (!buyerId) return false;
  await tg('copyMessage', {
    chat_id: buyerId,
    from_chat_id: ADMIN_ID,
    message_id: message.message_id,
  });
  await send(ADMIN_ID, 'Ответ отправлен покупателю.');
  return true;
}

async function onMessage(message) {
  if (message.chat.type !== 'private') return;
  const { from, text } = message;
  const isAdmin = from.id === ADMIN_ID;

  if (isAdmin && message.reply_to_message?.from?.is_bot && (await onAdminReply(message))) return;
  if (isAdmin && text === '/settings') return showAdminMenu();

  if (text?.startsWith('/start')) {
    const key = text.split(' ')[1];
    if (key && Object.hasOwn(CLASSES, key)) return sendPaymentDetails(from, key);
    await chooseClass(from.id);
    if (isAdmin) await showAdminMenu();
    return;
  }

  if (message.photo || message.document) {
    await send(from.id, 'За який майстер-клас ця оплата?', {
      reply_parameters: { message_id: message.message_id },
      reply_markup: classButtons('paid'),
    });
    return;
  }

  if (isAdmin) {
    await send(
      ADMIN_ID,
      'Чтобы ответить покупателю, ответь (свайпом) на его сообщение. Карта и пароли: /settings',
    );
    return;
  }

  // Anything else is a question for Daria.
  await send(
    ADMIN_ID,
    `Сообщение от ${describeUser(from)}:\n\n${(text ?? message.caption ?? '(не текст, попроси написать словами)').slice(0, 3500)}\n\nЧтобы ответить, ответь свайпом на это сообщение.\nid ${from.id}`,
  );
  await send(from.id, 'Дякуємо, повідомлення передали. Відповімо вам тут.');
}

export async function POST(request) {
  const given = Buffer.from(request.headers.get('x-telegram-bot-api-secret-token') ?? '');
  const expected = Buffer.from(webhookSecret());
  if (!token() || given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return new Response('forbidden', { status: 403 });
  }
  const update = await request.json();
  try {
    if (update.callback_query) await onCallback(update.callback_query);
    else if (update.message) {
      try {
        await onMessage(update.message);
      } catch (error) {
        console.error(error.message);
        const fallback =
          update.message.from.id === ADMIN_ID
            ? 'Не получилось. Попробуй ещё раз.'
            : 'Щось пішло не так. Спробуйте, будь ласка, ще раз.';
        await send(update.message.chat.id, fallback);
      }
    }
  } catch (error) {
    console.error(error.message);
  }
  // Always 200: otherwise Telegram repeats the update and buyers get duplicates.
  return new Response('ok');
}

// Registers the webhook. Safe to open more than once and by anyone.
export async function GET() {
  if (!token()) return Response.json({ ok: false, reason: 'SALES_BOT_TOKEN is not set' }, { status: 503 });
  try {
    await tg('setWebhook', {
      url: WEBHOOK_URL,
      secret_token: webhookSecret(),
      allowed_updates: ['message', 'callback_query'],
    });
    const me = await tg('getMe');
    return Response.json({ ok: true, bot: me.username });
  } catch (error) {
    console.error(error.message);
    // Only Telegram's own text goes out: other errors could quote the URL with the token.
    const reason = error.fromTelegram ? error.message : 'request failed';
    const looksValid = /^\d+:[\w-]{35}$/.test(token());
    return Response.json({ ok: false, reason, looksValid }, { status: 502 });
  }
}
