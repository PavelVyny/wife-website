// Classes are paid for by hand: the button opens a chat with Daria with a
// ready message, she sends the payment details, then the bot link and code.
const TELEGRAM = 'kam4633';

export function signupUrl(className: string, price: string): string {
  const text = `Вітаю! Хочу на майстер-клас «${className}» за ${price}. Надішліть, будь ласка, реквізити для оплати.`;
  return `https://t.me/${TELEGRAM}?text=${encodeURIComponent(text)}`;
}
