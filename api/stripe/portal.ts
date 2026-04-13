import { createPortalSession, getAuthenticatedUser } from '../lib/stripe-billing.js';

export default async function handler(req: any, res: any): Promise<void> {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  try {
    const user = await getAuthenticatedUser(req);
    const session = await createPortalSession({ req, user });

    res.status(200).json({
      url: session.url,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Failed to create billing portal session';
    res.status(500).json({ error: message });
  }
}
