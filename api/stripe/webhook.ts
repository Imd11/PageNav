import Stripe from 'stripe';
import {
  getStripe,
  getWebhookSecret,
  markEntitlementCanceled,
  readRawBody,
  syncEntitlementFromSubscription,
} from '../lib/stripe-billing.js';

export const config = {
  api: {
    bodyParser: false,
  },
};

export default async function handler(req: any, res: any): Promise<void> {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).send('Method not allowed');
    return;
  }

  const signature = req.headers['stripe-signature'];
  if (!signature || Array.isArray(signature)) {
    res.status(400).send('Missing Stripe signature');
    return;
  }

  try {
    const rawBody = await readRawBody(req);
    const stripe = getStripe();
    const event = stripe.webhooks.constructEvent(rawBody, signature, getWebhookSecret());

    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object as Stripe.Checkout.Session;
        if (session.subscription) {
          const subscriptionId =
            typeof session.subscription === 'string'
              ? session.subscription
              : session.subscription.id;
          const subscription = await stripe.subscriptions.retrieve(subscriptionId);
          await syncEntitlementFromSubscription(subscription);
        }
        break;
      }

      case 'customer.subscription.created':
      case 'customer.subscription.updated': {
        const subscription = event.data.object as Stripe.Subscription;
        await syncEntitlementFromSubscription(subscription);
        break;
      }

      case 'customer.subscription.deleted': {
        const subscription = event.data.object as Stripe.Subscription;
        await markEntitlementCanceled(subscription);
        break;
      }

      default:
        break;
    }

    res.status(200).json({ received: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Webhook handler failed';
    res.status(400).send(message);
  }
}
