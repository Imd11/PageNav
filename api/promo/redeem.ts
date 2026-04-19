import { redeemPromoCode } from '../lib/promo-codes.js';

export default async function handler(req: any, res: any): Promise<void> {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const code = typeof req.body?.code === 'string' ? req.body.code : '';

  try {
    const result = await redeemPromoCode(req, code);
    res.status(200).json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to redeem promo code';
    const status =
      message === 'Missing bearer token' || message.startsWith('Failed to verify session')
        ? 401
        : 500;

    res.status(status).json({ success: false, code: 'server_error', message });
  }
}
