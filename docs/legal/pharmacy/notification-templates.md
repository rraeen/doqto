# Pharmacy order notification templates

> **Status: to be submitted for approval.** These WhatsApp utility templates are in the registry (`apps/api/src/integrations/whatsapp/templates.ts`) and in the submission pack (`infra/whatsapp/TEMPLATES-SUBMISSION.md`), but none has been submitted to Meta yet. Story PH-54. Wording is a draft for the owner and counsel.

## Rules every message follows (ADR 0011)

- Only these values appear: the **order number**, the **shop name**, an **amount in rupees**, or an **item count**. Never a medicine name, an address, a phone number, a prescription detail or the delivery code.
- The **delivery code is never sent**. The "out for delivery" message tells the patient to open the app to see it.
- One message per order and event: a replayed webhook, a retried job or a repeated tap sends nothing twice.
- A message that fails never changes the order. Failures are logged with the order number only.
- In demo mode every patient message lands in the Demo inbox. A patient who stopped WhatsApp (STOP) gets the same text by SMS.

## Patient messages

Parameters: `{{1}}` order number (for example `PH-20261128-4821`), `{{2}}` shop name, `{{3}}` or `{{2}}` amount in rupees as shown in each row.

| Template key | When | English | Hindi |
| --- | --- | --- | --- |
| `pharmacy_order_accepted` (`doqto_pharmacy_order_accepted`) | The shop accepts a paid order. Params: order, shop. | Your order {{1}} from {{2}} has been accepted. The shop is getting it ready. | आपका ऑर्डर {{1}} ({{2}} से) स्वीकार कर लिया गया है। दुकान उसे तैयार कर रही है। |
| `pharmacy_order_rejected` (`doqto_pharmacy_order_rejected`) | The shop rejects a paid order. Params: order, shop, amount. | Your order {{1}} could not be accepted by {{2}}. Rs {{3}} will be refunded to your original payment method. | आपका ऑर्डर {{1}} दुकान {{2}} द्वारा स्वीकार नहीं किया जा सका। Rs {{3}} आपके मूल भुगतान माध्यम में वापस किए जाएँगे। |
| `pharmacy_order_placed_cod` (`doqto_pharmacy_order_placed_cod`) | A cash on delivery order is placed (PH-101). Params: order, amount. | Your order {{1}} is placed. Please pay Rs {{2}} in cash to the Doqto delivery person when it arrives. Keep the exact amount ready. | आपका ऑर्डर {{1}} हो गया है। डिलीवरी पर Doqto डिलीवरी व्यक्ति को Rs {{2}} नकद दें। सही रकम तैयार रखें। |
| `pharmacy_order_packed` (`doqto_pharmacy_order_packed`) | The shop marks the order packed. Params: order, shop. | Your order {{1}} from {{2}} is packed and waiting for Doqto delivery. | आपका ऑर्डर {{1}} ({{2}} से) पैक हो गया है और Doqto डिलीवरी का इंतज़ार कर रहा है। |
| `pharmacy_order_ready_for_pickup` (`doqto_pharmacy_order_ready_for_pickup`) | The shop marks a pickup order ready (PH-102). Params: order, shop. Never the pickup code. | Your order {{1}} from {{2}} is ready for pickup. Open the Doqto app to see your pickup code and show it at the shop. | आपका ऑर्डर {{1}} ({{2}} से) लेने के लिए तैयार है। पिकअप कोड देखने के लिए Doqto ऐप खोलें और दुकान पर दिखाएँ। |
| `pharmacy_order_out_for_delivery` (`doqto_pharmacy_order_out_for_delivery`) | Doqto delivery takes it out. Params: order. | Your order {{1}} is out for delivery. Open the Doqto app to see your delivery code. Tell it to the delivery person only when you have your order in hand. | आपका ऑर्डर {{1}} डिलीवरी के लिए निकल चुका है। डिलीवरी कोड देखने के लिए Doqto ऐप खोलें। कोड डिलीवरी करने वाले को तभी बताएँ जब ऑर्डर आपके हाथ में हो। |
| `pharmacy_order_delivered` (`doqto_pharmacy_order_delivered`) | Delivered with the code. Params: order, shop. | Your order {{1}} from {{2}} has been delivered. If something is wrong, report a problem in the Doqto app within 48 hours. | आपका ऑर्डर {{1}} ({{2}} से) पहुँचा दिया गया है। कुछ गड़बड़ हो तो 48 घंटे के भीतर Doqto ऐप में "समस्या बताएँ" से सूचित करें। |
| `pharmacy_order_refunded` (`doqto_pharmacy_order_refunded`) | A refund is made: a cancel, items that were unavailable, or a support decision. Params: order, amount. | Your order {{1}}: Rs {{2}} is being returned to you. It usually reaches your account within 5 to 7 working days. | आपका ऑर्डर {{1}}: Rs {{2}} आपको लौटाए जा रहे हैं। यह आम तौर पर 5 से 7 कार्यदिवस में आपके खाते में पहुँच जाता है। |
| `pharmacy_items_unavailable` (`doqto_pharmacy_items_unavailable`) | The shop marked items unavailable; the patient must answer. Params: order, shop. | Some items in your order {{1}} from {{2}} are unavailable. Open the Doqto app within 15 minutes to accept the rest of the order or cancel it. | आपके ऑर्डर {{1}} ({{2}} से) की कुछ चीज़ें उपलब्ध नहीं हैं। बाकी ऑर्डर स्वीकार करने या रद्द करने के लिए 15 मिनट के भीतर Doqto ऐप खोलें। |
| `pharmacy_partial_fill_timed_out` (`doqto_pharmacy_partial_fill_timed_out`) | No answer in 15 minutes; the order is cancelled and refunded. Params: order, amount. | We did not hear from you about the unavailable items in order {{1}}, so it was cancelled. Rs {{2}} will be refunded to your original payment method. | ऑर्डर {{1}} की अनुपलब्ध चीज़ों पर आपका जवाब नहीं मिला, इसलिए ऑर्डर रद्द कर दिया गया। Rs {{2}} आपके मूल भुगतान माध्यम में वापस किए जाएँगे। |
| `pharmacy_dispute_resolved` (`doqto_pharmacy_dispute_resolved`) | Doqto support closes a problem report. Params: order. | Doqto support has looked at your report about order {{1}}. Open the Doqto app to see the outcome. | आपके ऑर्डर {{1}} की शिकायत पर Doqto सहायता ने विचार कर लिया है। नतीजा देखने के लिए Doqto ऐप खोलें। |

All are `UTILITY` category (transactional) and have no marketing wording. A rejected order is told by `pharmacy_order_rejected` (with the amount) and an unanswered partial fill by `pharmacy_partial_fill_timed_out`, so those two do not also get `pharmacy_order_refunded`.

## Shop message

An email, sent once when an order is paid, to the shop owner and to staff who hold the `orders` permission (owner, manager and pharmacist roles).

| Template key | Params | Content (the email provider owns the final wording) |
| --- | --- | --- |
| `pharmacy_commission_changed` | new commission percent only (PH-64) | "Doqto changed your commission to {percent}%. It applies to orders delivered from now on." No order, patient or medicine data. |
| `pharmacy_shop_suspended` | none (PH-64) | "Your shop has been suspended and is hidden from patients. Open orders can still be finished. The reason is in your Doqto console." |
| `pharmacy_shop_reinstated` | none (PH-64) | "Your shop is active again and visible to patients." |
| `pharmacy_new_order` | order number, number of items | "New paid order {order} with {n} items. Open the Doqto console to accept or reject it within 15 minutes." No patient name, phone, address or medicine name. |
| `pharmacy_stock_alerts` | number of low-stock products, number of products expiring within 30 days (PH-65) | "Stock check: {low} products are at or below their alert level and {expiring} have stock expiring within 30 days or already expired. Open Products in your Doqto console to see them." Counts only: no medicine name. Sent once a day, around 08:00 IST, to the owner and staff with the products permission; not sent when both are 0 or the shop is suspended. |
