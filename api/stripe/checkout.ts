import {
  createCheckoutSession,
  getAuthenticatedUser,
  type BillingPlanKey,
} from '../lib/stripe-billing.js';

export default async function handler(req: any, res: any): Promise<void> {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  try {
    const plan = req.body?.plan as BillingPlanKey | undefined;
    if (plan !== 'monthly' && plan !== 'yearly') {
      res.status(400).json({ error: 'Invalid billing plan' });
      return;
    }

    const user = await getAuthenticatedUser(req);
    const session = await createCheckoutSession({
      req,
      user,
      plan,
    });

    res.status(200).json({
      url: session.url,
      sessionId: session.id,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to create checkout session';
    res.status(500).json({ error: message });
  }
}
