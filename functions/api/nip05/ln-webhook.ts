// Public trigger only: settlement rechecks the payment with phoenixd. The
// node's configured IP exemption and per-rail budget live in shared plumbing.
import { paymentWebhook } from '../../lib/pay/webhook'
import { settleByPaymentHash } from '../../lib/settle'
export const onRequestPost = paymentWebhook('nip05_ln_webhook_ip', settleByPaymentHash)
