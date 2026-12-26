import { CLASSES } from './classes.js';

// Sign-ups go to the sales bot (api/bot.js): it sends the payment details,
// takes the receipt, and gives access once Daria approves.
export const SALES_BOT_URL = 'https://t.me/Floralab_education_bot';

export function signupUrl(key: keyof typeof CLASSES): string {
  return `${SALES_BOT_URL}?start=${key}`;
}
