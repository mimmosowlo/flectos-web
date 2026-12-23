// Same public trigger contract, separate budget and entitlement settlement.
import { paymentWebhook } from '../../lib/pay/webhook'
import { settleGeneric } from '../../lib/pay/settle'
export const onRequestPost = paymentWebhook('entitlement_ln_webhook_ip', settleGeneric)
