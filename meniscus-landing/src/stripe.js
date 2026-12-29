const STRIPE_API_BASE = 'https://api.stripe.com/v1';

export function isStripeConfigured(env) {
  const sk = String(env?.STRIPE_SECRET_KEY || '').trim();
  const pk = String(env?.STRIPE_PUBLISHABLE_KEY || '').trim();
  return Boolean(
    sk &&
      pk &&
      (sk.startsWith('sk_') || sk.startsWith('rk_')) &&
      pk.startsWith('pk_')
  );
}

/**
 * Create either a live/test Stripe PaymentIntent in CAD or a request-to-book hold when Stripe keys are absent.
 */
export async function createBookingPaymentIntent({
  env,
  booking,
  session,
  totalAmountCents = null,
  seriesCount = 1,
  seriesId = null
}) {
  if (!isStripeConfigured(env)) {
    const id = `req_${crypto.randomUUID().replace(/-/g, '')}`;
    return {
      provider: 'request',
      paymentIntentId: id,
      clientSecret: `${id}_secret_request`
    };
  }

  const count = Math.max(1, Number(seriesCount || 1));
  const chargeAmountCents =
    Number.isFinite(Number(totalAmountCents)) && Number(totalAmountCents) > 0
      ? Math.round(Number(totalAmountCents))
      : session.amountCents * count;
  const description =
    count > 1
      ? `${session.title} (${count}-session series · ${booking.referenceCode})`
      : `${session.title} (${booking.referenceCode})`;

  const form = new URLSearchParams();
  form.set('amount', String(chargeAmountCents));
  form.set('currency', 'cad');
  form.set('automatic_payment_methods[enabled]', 'true');
  form.set('description', description);
  form.set('receipt_email', booking.clientEmail);
  form.set('metadata[booking_id]', booking.id);
  form.set('metadata[reference_code]', booking.referenceCode);
  form.set('metadata[session_id]', session.id);
  form.set('metadata[mode]', booking.mode);
  form.set('metadata[start_utc]', booking.startUtc);
  if (seriesId && count > 1) {
    form.set('metadata[series_id]', String(seriesId));
    form.set('metadata[series_count]', String(count));
  }

  const res = await fetch(`${STRIPE_API_BASE}/payment_intents`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${String(env.STRIPE_SECRET_KEY).trim()}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Idempotency-Key': `meniscus-intent-${booking.id}`
    },
    body: form.toString()
  });

  const data = await res.json();
  if (!res.ok || !data?.id || !data?.client_secret) {
    const msg = data?.error?.message || `Stripe returned HTTP ${res.status}`;
    throw new Error(msg);
  }

  return {
    provider: 'stripe',
    paymentIntentId: data.id,
    clientSecret: data.client_secret
  };
}

export async function retrieveStripePaymentIntent(env, paymentIntentId) {
  const res = await fetch(`${STRIPE_API_BASE}/payment_intents/${encodeURIComponent(paymentIntentId)}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${String(env.STRIPE_SECRET_KEY).trim()}`
    }
  });
  const data = await res.json();
  if (!res.ok) {
    const msg = data?.error?.message || `Unable to verify payment status (HTTP ${res.status})`;
    throw new Error(msg);
  }
  return data;
}
