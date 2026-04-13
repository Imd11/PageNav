import { startCheckout } from './billing-client.js';

function bindPricingButtons() {
  document.querySelectorAll('[data-billing-plan]').forEach((element) => {
    element.addEventListener('click', async (event) => {
      event.preventDefault();

      const button = event.currentTarget;
      const plan = button.dataset.billingPlan;
      const originalLabel = button.querySelector('span')?.textContent || button.textContent || '';

      button.dataset.loading = 'true';
      if (button.querySelector('span')) {
        button.querySelector('span').textContent = 'Loading...';
      } else {
        button.textContent = 'Loading...';
      }

      try {
        await startCheckout(plan);
      } catch (error) {
        console.error('[PageNav] Failed to start checkout.', error);
        button.dataset.loading = 'false';
        if (button.querySelector('span')) {
          button.querySelector('span').textContent = originalLabel;
        } else {
          button.textContent = originalLabel;
        }
      }
    });
  });
}

bindPricingButtons();
