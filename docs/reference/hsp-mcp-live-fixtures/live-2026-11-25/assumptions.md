# Mock assumptions vs this run (HSP-INTEGRATION §15)

Run: **HSP LIVE** · 2026-11-25T09:47:53.324Z · checkout `0x10665e4e294d9345b39ea78b5ffca30d8173daa20e13e17615f33cd62208006c`

| # | Status | Evidence |
|---|---|---|
| M1 | unobservable | no business (isError) result in this run |
| M2 | unobservable | HTTP status mapping needs an error |
| M3 | unobservable | duplicate details.id not attempted |
| M4 | unobservable | no create_order snapshot |
| M5 | unobservable | merchant_authorization format (stripped from fixtures) |
| M6 | confirmed | cart_mandate_id order-cp-6cb46b5be407cb640badc543 vs contents.id order-cp-6cb46b5be407cb640badc543; payment_amount {"currency":"USD","value":"0.20"}; base_fee "0.01" |
| M7 | confirmed | gas_fee_configs [{"gas_fee_advanced":true,"network":"base-sepolia"}] |
| M8 | confirmed | token_total_raw 200040 vs 200040 (= 0.2 USD ÷ 0.9998) |
| M9 | unobservable | payer == pay_to not attempted |
| M10 | unobservable | prepare edge cases not attempted |
| M11 | corrected | payment_details_total "0.2" vs cart total 0.20 |
| M12 | unobservable | modified payload not attempted |
| M13 | confirmed | header {"alg":"HS256","typ":"JWT"} claims keys exp,iss,transaction_data |
| M14 | unobservable | re-submit not attempted |
| M15 | corrected | submit data keys: flow_id,metadata |
| M16 | confirmed | observed status progression: payment-included → payment-safe (timing differs from the mock) |
| M17 | unobservable | unpaid query shape not captured |
| M18 | unobservable | late query behaviour needs 15–40 min |
| M19 | unobservable | mock-internal (how hsp-mock settles); the live relayer is not visible in the MCP responses |
| M20 | unobservable | no 30043 in this run |
| M21 | unobservable | double-pay not attempted |
| M22 | confirmed | payment_request_id cp-6cb46b5be407cb640badc543 vs our details.id cp-6cb46b5be407cb640badc543 |
| M23 | confirmed | tx_signature 0x20acc46c4bfb592f7f…, to_pay_address 0xaC6f2b7bFaa9b117Ca315A9f95Bf75710441F4BA |
| M24 | unobservable | no rejected finalize/submit in this run |
| M25 | confirmed | validAfter 0 vs prepare at 1795599954 |
| M26 | confirmed | payment_response.details.payment_payload is base64 JSON carrying payload.signature (65 bytes) |
| merchant_name | confirmed | echoed ChainPe vs ours ChainPe |
| attribution_verified | confirmed | attribution_verified true |
