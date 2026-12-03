# Doqto WhatsApp templates: BSP submission pack

Generated from `apps/api/src/integrations/whatsapp/templates.ts` (INT-09). Do not edit by hand; change the code and regenerate with
`WRITE_PACK=1 npx jest src/integrations/whatsapp/templates` in `apps/api`.

How to submit: create each template below in the BSP portal (AiSensy or Interakt) under the WhatsApp Business account, once in **English (en)** and once in **Hindi (hi)**, with the same template name. Category exactly as listed; no marketing templates. Paste the body and footer as shown (keep the line breaks and the `*bold*` markers), and enter the sample values in parameter order. Submit all of them in one batch; approval can take a day or more, and a rejected template can be edited and resubmitted.

Authentication templates: Meta supplies the wording (including the Hindi text) and only the code varies. Choose "Copy code" as the button type, turn on the security disclaimer and set the expiry to 5 minutes.

## doqto_otp

- Category: **AUTHENTICATION**
- Code keys: `otp_login`, `otp_visit`
- Sent when: Login OTP (POST /auth/otp/request) and walk-in check-in OTP (INT-08). Sent directly, never stored in the outbox.

### English (en)

Body:

```
*{{1}}* is your verification code. For your security, do not share this code.
```

Footer: `This code expires in 5 minutes.`

Samples:

1. code: 482913

Preview:

```
*482913* is your verification code. For your security, do not share this code.

This code expires in 5 minutes.
```

### Hindi (hi)

Body:

```
*{{1}}* आपका वेरिफ़िकेशन कोड है। अपनी सुरक्षा के लिए, इसे किसी के साथ शेयर न करें।
```

Footer: `यह कोड 5 मिनट में समाप्त हो जाएगा।`

Samples:

1. code: 482913

Preview:

```
*482913* आपका वेरिफ़िकेशन कोड है। अपनी सुरक्षा के लिए, इसे किसी के साथ शेयर न करें।

यह कोड 5 मिनट में समाप्त हो जाएगा।
```

## doqto_booking_confirmed

- Category: **UTILITY**
- Code keys: `booking_confirmed`
- Sent when: Payment webhook confirms a booking (BE-27); also manual bookings with a visit code.

### English (en)

Body:

```
Your appointment with Dr {{1}} at {{2}} is confirmed for {{3}} at {{4}}.

Your visit code is *{{5}}*. Tell it to the front desk when you arrive.

See live status and your place in the queue: {{6}}

Doqto
```

Footer: `Reply STOP to stop updates`

Samples:

1. doctorName: Anil Sharma
2. clinicName: Sharma Clinic, Civil Lines
3. date: Mon, 12 Oct
4. time: 10:30 AM
5. visitCode: 4821
6. liveStatusLink: https://doqto.in/a/7Kp2Qx

Preview:

```
Your appointment with Dr Anil Sharma at Sharma Clinic, Civil Lines is confirmed for Mon, 12 Oct at 10:30 AM.

Your visit code is *4821*. Tell it to the front desk when you arrive.

See live status and your place in the queue: https://doqto.in/a/7Kp2Qx

Doqto

Reply STOP to stop updates
```

### Hindi (hi)

Body:

```
आपकी अपॉइंटमेंट डॉ. {{1}} के साथ {{2}} में {{3}} को {{4}} बजे पक्की हो गई है।

आपका विज़िट कोड *{{5}}* है। क्लिनिक पहुँचकर रिसेप्शन पर यह कोड बताएँ।

लाइव स्टेटस और कतार में अपनी जगह देखें: {{6}}

Doqto
```

Footer: `अपडेट बंद करने के लिए STOP लिखें`

Samples:

1. doctorName: अनिल शर्मा
2. clinicName: शर्मा क्लिनिक, सिविल लाइन्स
3. date: सोम, 12 अक्टूबर
4. time: सुबह 10:30
5. visitCode: 4821
6. liveStatusLink: https://doqto.in/a/7Kp2Qx

Preview:

```
आपकी अपॉइंटमेंट डॉ. अनिल शर्मा के साथ शर्मा क्लिनिक, सिविल लाइन्स में सोम, 12 अक्टूबर को सुबह 10:30 बजे पक्की हो गई है।

आपका विज़िट कोड *4821* है। क्लिनिक पहुँचकर रिसेप्शन पर यह कोड बताएँ।

लाइव स्टेटस और कतार में अपनी जगह देखें: https://doqto.in/a/7Kp2Qx

Doqto

अपडेट बंद करने के लिए STOP लिखें
```

## doqto_reminder_day_before

- Category: **UTILITY**
- Code keys: `reminder_day_before`
- Sent when: Evening-before reminder job (BE-30).

### English (en)

Body:

```
Reminder: your appointment with Dr {{1}} at {{2}} is tomorrow at {{3}}.

Check whether the doctor is running late before you leave: {{4}}

Reply CANCEL if you can no longer come.
```

Footer: `Reply STOP to stop updates`

Samples:

1. doctorName: Anil Sharma
2. clinicName: Sharma Clinic, Civil Lines
3. time: 10:30 AM
4. liveStatusLink: https://doqto.in/a/7Kp2Qx

Preview:

```
Reminder: your appointment with Dr Anil Sharma at Sharma Clinic, Civil Lines is tomorrow at 10:30 AM.

Check whether the doctor is running late before you leave: https://doqto.in/a/7Kp2Qx

Reply CANCEL if you can no longer come.

Reply STOP to stop updates
```

### Hindi (hi)

Body:

```
याद दिलाना: डॉ. {{1}} के साथ {{2}} में आपकी अपॉइंटमेंट कल {{3}} बजे है।

निकलने से पहले देख लें कि डॉक्टर देर से तो नहीं चल रहे: {{4}}

अगर आप नहीं आ पाएँगे तो CANCEL लिखें।
```

Footer: `अपडेट बंद करने के लिए STOP लिखें`

Samples:

1. doctorName: अनिल शर्मा
2. clinicName: शर्मा क्लिनिक, सिविल लाइन्स
3. time: सुबह 10:30
4. liveStatusLink: https://doqto.in/a/7Kp2Qx

Preview:

```
याद दिलाना: डॉ. अनिल शर्मा के साथ शर्मा क्लिनिक, सिविल लाइन्स में आपकी अपॉइंटमेंट कल सुबह 10:30 बजे है।

निकलने से पहले देख लें कि डॉक्टर देर से तो नहीं चल रहे: https://doqto.in/a/7Kp2Qx

अगर आप नहीं आ पाएँगे तो CANCEL लिखें।

अपडेट बंद करने के लिए STOP लिखें
```

## doqto_reminder_two_hours

- Category: **UTILITY**
- Code keys: `reminder_two_hours`
- Sent when: 2-hours-before reminder job (BE-30).

### English (en)

Body:

```
Your appointment with Dr {{1}} at {{2}} is today at {{3}}.

Live status: {{4}}

Reply STATUS for an update or CANCEL to cancel.
```

Footer: `Reply STOP to stop updates`

Samples:

1. doctorName: Anil Sharma
2. clinicName: Sharma Clinic, Civil Lines
3. time: 10:30 AM
4. liveStatusLink: https://doqto.in/a/7Kp2Qx

Preview:

```
Your appointment with Dr Anil Sharma at Sharma Clinic, Civil Lines is today at 10:30 AM.

Live status: https://doqto.in/a/7Kp2Qx

Reply STATUS for an update or CANCEL to cancel.

Reply STOP to stop updates
```

### Hindi (hi)

Body:

```
डॉ. {{1}} के साथ {{2}} में आपकी अपॉइंटमेंट आज {{3}} बजे है।

लाइव स्टेटस: {{4}}

ताज़ा जानकारी के लिए STATUS लिखें, रद्द करने के लिए CANCEL लिखें।
```

Footer: `अपडेट बंद करने के लिए STOP लिखें`

Samples:

1. doctorName: अनिल शर्मा
2. clinicName: शर्मा क्लिनिक, सिविल लाइन्स
3. time: सुबह 10:30
4. liveStatusLink: https://doqto.in/a/7Kp2Qx

Preview:

```
डॉ. अनिल शर्मा के साथ शर्मा क्लिनिक, सिविल लाइन्स में आपकी अपॉइंटमेंट आज सुबह 10:30 बजे है।

लाइव स्टेटस: https://doqto.in/a/7Kp2Qx

ताज़ा जानकारी के लिए STATUS लिखें, रद्द करने के लिए CANCEL लिखें।

अपडेट बंद करने के लिए STOP लिखें
```

## doqto_doctor_running_late

- Category: **UTILITY**
- Code keys: `doctor_running_late`
- Sent when: Status alert: running late by 20+ minutes, or the delay grows by 15+ more (BE-22).

### English (en)

Body:

```
Dr {{1}} is running about {{2}} minutes late today. Your appointment is still on.

See the latest status before you leave: {{3}}

Reply CANCEL if you can no longer come.
```

Footer: `Reply STOP to stop updates`

Samples:

1. doctorName: Anil Sharma
2. delayMinutes: 30
3. liveStatusLink: https://doqto.in/a/7Kp2Qx

Preview:

```
Dr Anil Sharma is running about 30 minutes late today. Your appointment is still on.

See the latest status before you leave: https://doqto.in/a/7Kp2Qx

Reply CANCEL if you can no longer come.

Reply STOP to stop updates
```

### Hindi (hi)

Body:

```
डॉ. {{1}} आज लगभग {{2}} मिनट देर से चल रहे हैं। आपकी अपॉइंटमेंट रद्द नहीं हुई है।

निकलने से पहले ताज़ा स्टेटस देखें: {{3}}

अगर आप नहीं आ पाएँगे तो CANCEL लिखें।
```

Footer: `अपडेट बंद करने के लिए STOP लिखें`

Samples:

1. doctorName: अनिल शर्मा
2. delayMinutes: 30
3. liveStatusLink: https://doqto.in/a/7Kp2Qx

Preview:

```
डॉ. अनिल शर्मा आज लगभग 30 मिनट देर से चल रहे हैं। आपकी अपॉइंटमेंट रद्द नहीं हुई है।

निकलने से पहले ताज़ा स्टेटस देखें: https://doqto.in/a/7Kp2Qx

अगर आप नहीं आ पाएँगे तो CANCEL लिखें।

अपडेट बंद करने के लिए STOP लिखें
```

## doqto_appointment_cancelled_by_clinic

- Category: **UTILITY**
- Code keys: `appointment_cancelled_by_clinic`
- Sent when: Doctor on leave or done early with bookings left; clinic-side cancel (BE-22, BE-29). Full automatic refund.

### English (en)

Body:

```
Sorry, Dr {{1}} is not available on {{2}}, so your appointment has been cancelled.

Your booking fee of Rs {{3}} will be refunded to your original payment method, usually within 5 to 7 working days.

Book another time: {{4}}

Doqto
```

Footer: `Reply STOP to stop updates`

Samples:

1. doctorName: Anil Sharma
2. date: Mon, 12 Oct
3. feeRupees: 15
4. rebookLink: https://doqto.in/d/dr-anil-sharma-bareilly

Preview:

```
Sorry, Dr Anil Sharma is not available on Mon, 12 Oct, so your appointment has been cancelled.

Your booking fee of Rs 15 will be refunded to your original payment method, usually within 5 to 7 working days.

Book another time: https://doqto.in/d/dr-anil-sharma-bareilly

Doqto

Reply STOP to stop updates
```

### Hindi (hi)

Body:

```
माफ़ कीजिए, {{2}} को डॉ. {{1}} उपलब्ध नहीं हैं, इसलिए आपकी अपॉइंटमेंट रद्द कर दी गई है।

आपकी बुकिंग फ़ीस ₹{{3}} उसी तरीके से वापस की जाएगी जिससे आपने भुगतान किया था, आमतौर पर 5 से 7 कामकाजी दिनों में।

दूसरा समय बुक करें: {{4}}

Doqto
```

Footer: `अपडेट बंद करने के लिए STOP लिखें`

Samples:

1. doctorName: अनिल शर्मा
2. date: सोम, 12 अक्टूबर
3. feeRupees: 15
4. rebookLink: https://doqto.in/d/dr-anil-sharma-bareilly

Preview:

```
माफ़ कीजिए, सोम, 12 अक्टूबर को डॉ. अनिल शर्मा उपलब्ध नहीं हैं, इसलिए आपकी अपॉइंटमेंट रद्द कर दी गई है।

आपकी बुकिंग फ़ीस ₹15 उसी तरीके से वापस की जाएगी जिससे आपने भुगतान किया था, आमतौर पर 5 से 7 कामकाजी दिनों में।

दूसरा समय बुक करें: https://doqto.in/d/dr-anil-sharma-bareilly

Doqto

अपडेट बंद करने के लिए STOP लिखें
```

## doqto_turn_near

- Category: **UTILITY**
- Code keys: `turn_near`
- Sent when: Queue advance: the patient is 3 tokens away and has no Web Push (BE-22).

### English (en)

Body:

```
Your turn with Dr {{1}} is coming up: {{2}} patients are ahead of you.

Please reach the clinic now. Live queue: {{3}}

Doqto
```

Footer: `Reply STOP to stop updates`

Samples:

1. doctorName: Anil Sharma
2. tokensAhead: 3
3. liveStatusLink: https://doqto.in/a/7Kp2Qx

Preview:

```
Your turn with Dr Anil Sharma is coming up: 3 patients are ahead of you.

Please reach the clinic now. Live queue: https://doqto.in/a/7Kp2Qx

Doqto

Reply STOP to stop updates
```

### Hindi (hi)

Body:

```
डॉ. {{1}} के पास आपकी बारी आने वाली है: आपसे पहले {{2}} मरीज़ हैं।

कृपया अभी क्लिनिक पहुँचें। लाइव कतार: {{3}}

Doqto
```

Footer: `अपडेट बंद करने के लिए STOP लिखें`

Samples:

1. doctorName: अनिल शर्मा
2. tokensAhead: 3
3. liveStatusLink: https://doqto.in/a/7Kp2Qx

Preview:

```
डॉ. अनिल शर्मा के पास आपकी बारी आने वाली है: आपसे पहले 3 मरीज़ हैं।

कृपया अभी क्लिनिक पहुँचें। लाइव कतार: https://doqto.in/a/7Kp2Qx

Doqto

अपडेट बंद करने के लिए STOP लिखें
```

## doqto_refund_processed

- Category: **UTILITY**
- Code keys: `refund_processed`
- Sent when: Refund webhook `refund.processed` (INT-14, BE-29).

### English (en)

Body:

```
Your refund of Rs {{1}} for the appointment on {{2}} has been processed. It usually reaches your account within 5 to 7 working days.

Doqto
```

Samples:

1. feeRupees: 15
2. date: Mon, 12 Oct

Preview:

```
Your refund of Rs 15 for the appointment on Mon, 12 Oct has been processed. It usually reaches your account within 5 to 7 working days.

Doqto
```

### Hindi (hi)

Body:

```
आपकी {{2}} की अपॉइंटमेंट के लिए ₹{{1}} का रिफ़ंड प्रोसेस हो गया है। यह आमतौर पर 5 से 7 कामकाजी दिनों में आपके खाते में आ जाता है।

Doqto
```

Samples:

1. feeRupees: 15
2. date: सोम, 12 अक्टूबर

Preview:

```
आपकी सोम, 12 अक्टूबर की अपॉइंटमेंट के लिए ₹15 का रिफ़ंड प्रोसेस हो गया है। यह आमतौर पर 5 से 7 कामकाजी दिनों में आपके खाते में आ जाता है।

Doqto
```

## doqto_late_payment_refunded

- Category: **UTILITY**
- Code keys: `late_payment_refunded`
- Sent when: Payment arrived after the 10-minute hold expired and the slot was taken (BE-28).

### English (en)

Body:

```
Your payment reached us after your slot hold ended and the slot was booked by someone else, so we have refunded Rs {{1}}.

See available slots with Dr {{2}}: {{3}}

Doqto
```

Samples:

1. feeRupees: 15
2. doctorName: Anil Sharma
3. slotsLink: https://doqto.in/d/dr-anil-sharma-bareilly

Preview:

```
Your payment reached us after your slot hold ended and the slot was booked by someone else, so we have refunded Rs 15.

See available slots with Dr Anil Sharma: https://doqto.in/d/dr-anil-sharma-bareilly

Doqto
```

### Hindi (hi)

Body:

```
आपका भुगतान स्लॉट होल्ड खत्म होने के बाद मिला और वह स्लॉट किसी और ने बुक कर लिया, इसलिए हमने ₹{{1}} वापस कर दिए हैं।

डॉ. {{2}} के खाली स्लॉट देखें: {{3}}

Doqto
```

Samples:

1. feeRupees: 15
2. doctorName: अनिल शर्मा
3. slotsLink: https://doqto.in/d/dr-anil-sharma-bareilly

Preview:

```
आपका भुगतान स्लॉट होल्ड खत्म होने के बाद मिला और वह स्लॉट किसी और ने बुक कर लिया, इसलिए हमने ₹15 वापस कर दिए हैं।

डॉ. अनिल शर्मा के खाली स्लॉट देखें: https://doqto.in/d/dr-anil-sharma-bareilly

Doqto
```

## doqto_review_open

- Category: **UTILITY**
- Code keys: `review_open`
- Sent when: Review unlocks 24 hours after a verified visit (BE-38).

### English (en)

Body:

```
How was your visit to Dr {{1}}? You can now review it. Only patients with a verified visit can.

Write your review: {{2}}

Doqto
```

Footer: `Reply STOP to stop updates`

Samples:

1. doctorName: Anil Sharma
2. reviewLink: https://doqto.in/r/7Kp2Qx

Preview:

```
How was your visit to Dr Anil Sharma? You can now review it. Only patients with a verified visit can.

Write your review: https://doqto.in/r/7Kp2Qx

Doqto

Reply STOP to stop updates
```

### Hindi (hi)

Body:

```
डॉ. {{1}} के पास आपका अनुभव कैसा रहा? अब आप रिव्यू लिख सकते हैं। केवल वेरिफ़ाइड विज़िट वाले मरीज़ ही रिव्यू लिख सकते हैं।

रिव्यू लिखें: {{2}}

Doqto
```

Footer: `अपडेट बंद करने के लिए STOP लिखें`

Samples:

1. doctorName: अनिल शर्मा
2. reviewLink: https://doqto.in/r/7Kp2Qx

Preview:

```
डॉ. अनिल शर्मा के पास आपका अनुभव कैसा रहा? अब आप रिव्यू लिख सकते हैं। केवल वेरिफ़ाइड विज़िट वाले मरीज़ ही रिव्यू लिख सकते हैं।

रिव्यू लिखें: https://doqto.in/r/7Kp2Qx

Doqto

अपडेट बंद करने के लिए STOP लिखें
```

## doqto_review_reminder

- Category: **UTILITY**
- Code keys: `review_reminder`
- Sent when: Day 5 after unlock, sent once, never again (BE-38).

### English (en)

Body:

```
You can review your visit to Dr {{1}} until {{2}}.

Write your review: {{3}}

Doqto
```

Footer: `Reply STOP to stop updates`

Samples:

1. doctorName: Anil Sharma
2. lastDate: 11 Nov
3. reviewLink: https://doqto.in/r/7Kp2Qx

Preview:

```
You can review your visit to Dr Anil Sharma until 11 Nov.

Write your review: https://doqto.in/r/7Kp2Qx

Doqto

Reply STOP to stop updates
```

### Hindi (hi)

Body:

```
आप डॉ. {{1}} के पास अपनी विज़िट का रिव्यू {{2}} तक लिख सकते हैं।

रिव्यू लिखें: {{3}}

Doqto
```

Footer: `अपडेट बंद करने के लिए STOP लिखें`

Samples:

1. doctorName: अनिल शर्मा
2. lastDate: 11 नवंबर
3. reviewLink: https://doqto.in/r/7Kp2Qx

Preview:

```
आप डॉ. अनिल शर्मा के पास अपनी विज़िट का रिव्यू 11 नवंबर तक लिख सकते हैं।

रिव्यू लिखें: https://doqto.in/r/7Kp2Qx

Doqto

अपडेट बंद करने के लिए STOP लिखें
```

## doqto_review_replied

- Category: **UTILITY**
- Code keys: `review_replied`
- Sent when: Doctor posts a reply to the patient review (BE-36).

### English (en)

Body:

```
Dr {{1}} has replied to your review.

Read the reply: {{2}}

Doqto
```

Footer: `Reply STOP to stop updates`

Samples:

1. doctorName: Anil Sharma
2. reviewLink: https://doqto.in/r/7Kp2Qx

Preview:

```
Dr Anil Sharma has replied to your review.

Read the reply: https://doqto.in/r/7Kp2Qx

Doqto

Reply STOP to stop updates
```

### Hindi (hi)

Body:

```
डॉ. {{1}} ने आपके रिव्यू का जवाब दिया है।

जवाब पढ़ें: {{2}}

Doqto
```

Footer: `अपडेट बंद करने के लिए STOP लिखें`

Samples:

1. doctorName: अनिल शर्मा
2. reviewLink: https://doqto.in/r/7Kp2Qx

Preview:

```
डॉ. अनिल शर्मा ने आपके रिव्यू का जवाब दिया है।

जवाब पढ़ें: https://doqto.in/r/7Kp2Qx

Doqto

अपडेट बंद करने के लिए STOP लिखें
```

## doqto_pharmacy_order_accepted

- Category: **UTILITY**
- Code keys: `pharmacy_order_accepted`
- Sent when: The shop accepts a paid pharmacy order (PH-46).

### English (en)

Body:

```
Your order {{1}} from {{2}} has been accepted. The shop is getting it ready.

Doqto
```

Samples:

1. orderNumber: PH-20261128-4821
2. shopName: Sharma Medical Store

Preview:

```
Your order PH-20261128-4821 from Sharma Medical Store has been accepted. The shop is getting it ready.

Doqto
```

### Hindi (hi)

Body:

```
आपका ऑर्डर {{1}} ({{2}} से) स्वीकार कर लिया गया है। दुकान उसे तैयार कर रही है।

Doqto
```

Samples:

1. orderNumber: PH-20261128-4821
2. shopName: शर्मा मेडिकल स्टोर

Preview:

```
आपका ऑर्डर PH-20261128-4821 (शर्मा मेडिकल स्टोर से) स्वीकार कर लिया गया है। दुकान उसे तैयार कर रही है।

Doqto
```

## doqto_pharmacy_order_rejected

- Category: **UTILITY**
- Code keys: `pharmacy_order_rejected`
- Sent when: The shop rejects a paid pharmacy order; the payment is refunded (PH-46).

### English (en)

Body:

```
Your order {{1}} could not be accepted by {{2}}. Rs {{3}} will be refunded to your original payment method.

Doqto
```

Samples:

1. orderNumber: PH-20261128-4821
2. shopName: Sharma Medical Store
3. amountRupees: 350

Preview:

```
Your order PH-20261128-4821 could not be accepted by Sharma Medical Store. Rs 350 will be refunded to your original payment method.

Doqto
```

### Hindi (hi)

Body:

```
आपका ऑर्डर {{1}} दुकान {{2}} द्वारा स्वीकार नहीं किया जा सका। Rs {{3}} आपके मूल भुगतान माध्यम में वापस किए जाएँगे।

Doqto
```

Samples:

1. orderNumber: PH-20261128-4821
2. shopName: शर्मा मेडिकल स्टोर
3. amountRupees: 350

Preview:

```
आपका ऑर्डर PH-20261128-4821 दुकान शर्मा मेडिकल स्टोर द्वारा स्वीकार नहीं किया जा सका। Rs 350 आपके मूल भुगतान माध्यम में वापस किए जाएँगे।

Doqto
```

## doqto_pharmacy_order_placed_cod

- Category: **UTILITY**
- Code keys: `pharmacy_order_placed_cod`
- Sent when: A cash on delivery pharmacy order is placed (PH-101).

### English (en)

Body:

```
Your order {{1}} is placed. Please pay Rs {{2}} in cash to the Doqto delivery person when it arrives. Keep the exact amount ready.

Doqto
```

Samples:

1. orderNumber: PH-20261128-4821
2. amountRupees: 350

Preview:

```
Your order PH-20261128-4821 is placed. Please pay Rs 350 in cash to the Doqto delivery person when it arrives. Keep the exact amount ready.

Doqto
```

### Hindi (hi)

Body:

```
आपका ऑर्डर {{1}} हो गया है। डिलीवरी पर Doqto डिलीवरी व्यक्ति को Rs {{2}} नकद दें। सही रकम तैयार रखें।

Doqto
```

Samples:

1. orderNumber: PH-20261128-4821
2. amountRupees: 350

Preview:

```
आपका ऑर्डर PH-20261128-4821 हो गया है। डिलीवरी पर Doqto डिलीवरी व्यक्ति को Rs 350 नकद दें। सही रकम तैयार रखें।

Doqto
```

## doqto_pharmacy_order_ready_for_pickup

- Category: **UTILITY**
- Code keys: `pharmacy_order_ready_for_pickup`
- Sent when: The shop marks a pickup order ready (PH-102). Never carries the pickup code.

### English (en)

Body:

```
Your order {{1}} from {{2}} is ready for pickup. Open the Doqto app to see your pickup code and show it at the shop.

Doqto
```

Samples:

1. orderNumber: PH-20261128-4821
2. shopName: Sharma Medical Store

Preview:

```
Your order PH-20261128-4821 from Sharma Medical Store is ready for pickup. Open the Doqto app to see your pickup code and show it at the shop.

Doqto
```

### Hindi (hi)

Body:

```
आपका ऑर्डर {{1}} ({{2}} से) लेने के लिए तैयार है। पिकअप कोड देखने के लिए Doqto ऐप खोलें और दुकान पर दिखाएँ।

Doqto
```

Samples:

1. orderNumber: PH-20261128-4821
2. shopName: शर्मा मेडिकल स्टोर

Preview:

```
आपका ऑर्डर PH-20261128-4821 (शर्मा मेडिकल स्टोर से) लेने के लिए तैयार है। पिकअप कोड देखने के लिए Doqto ऐप खोलें और दुकान पर दिखाएँ।

Doqto
```

## doqto_pharmacy_order_packed

- Category: **UTILITY**
- Code keys: `pharmacy_order_packed`
- Sent when: The shop marks a pharmacy order packed (PH-46).

### English (en)

Body:

```
Your order {{1}} from {{2}} is packed and waiting for Doqto delivery.

Doqto
```

Samples:

1. orderNumber: PH-20261128-4821
2. shopName: Sharma Medical Store

Preview:

```
Your order PH-20261128-4821 from Sharma Medical Store is packed and waiting for Doqto delivery.

Doqto
```

### Hindi (hi)

Body:

```
आपका ऑर्डर {{1}} ({{2}} से) पैक हो गया है और Doqto डिलीवरी का इंतज़ार कर रहा है।

Doqto
```

Samples:

1. orderNumber: PH-20261128-4821
2. shopName: शर्मा मेडिकल स्टोर

Preview:

```
आपका ऑर्डर PH-20261128-4821 (शर्मा मेडिकल स्टोर से) पैक हो गया है और Doqto डिलीवरी का इंतज़ार कर रहा है।

Doqto
```

## doqto_pharmacy_order_out_for_delivery

- Category: **UTILITY**
- Code keys: `pharmacy_order_out_for_delivery`
- Sent when: Doqto delivery takes a pharmacy order out for delivery (PH-50). Never carries the code.

### English (en)

Body:

```
Your order {{1}} is out for delivery.

Open the Doqto app to see your delivery code. Tell it to the delivery person only when you have your order in hand.

Doqto
```

Samples:

1. orderNumber: PH-20261128-4821

Preview:

```
Your order PH-20261128-4821 is out for delivery.

Open the Doqto app to see your delivery code. Tell it to the delivery person only when you have your order in hand.

Doqto
```

### Hindi (hi)

Body:

```
आपका ऑर्डर {{1}} डिलीवरी के लिए निकल चुका है।

डिलीवरी कोड देखने के लिए Doqto ऐप खोलें। कोड डिलीवरी करने वाले को तभी बताएँ जब ऑर्डर आपके हाथ में हो।

Doqto
```

Samples:

1. orderNumber: PH-20261128-4821

Preview:

```
आपका ऑर्डर PH-20261128-4821 डिलीवरी के लिए निकल चुका है।

डिलीवरी कोड देखने के लिए Doqto ऐप खोलें। कोड डिलीवरी करने वाले को तभी बताएँ जब ऑर्डर आपके हाथ में हो।

Doqto
```

## doqto_pharmacy_order_delivered

- Category: **UTILITY**
- Code keys: `pharmacy_order_delivered`
- Sent when: Doqto delivery marks a pharmacy order delivered with the delivery code (PH-50).

### English (en)

Body:

```
Your order {{1}} from {{2}} has been delivered.

If something is wrong, report a problem in the Doqto app within 48 hours.

Doqto
```

Samples:

1. orderNumber: PH-20261128-4821
2. shopName: Sharma Medical Store

Preview:

```
Your order PH-20261128-4821 from Sharma Medical Store has been delivered.

If something is wrong, report a problem in the Doqto app within 48 hours.

Doqto
```

### Hindi (hi)

Body:

```
आपका ऑर्डर {{1}} ({{2}} से) पहुँचा दिया गया है।

कुछ गड़बड़ हो तो 48 घंटे के भीतर Doqto ऐप में "समस्या बताएँ" से सूचित करें।

Doqto
```

Samples:

1. orderNumber: PH-20261128-4821
2. shopName: शर्मा मेडिकल स्टोर

Preview:

```
आपका ऑर्डर PH-20261128-4821 (शर्मा मेडिकल स्टोर से) पहुँचा दिया गया है।

कुछ गड़बड़ हो तो 48 घंटे के भीतर Doqto ऐप में "समस्या बताएँ" से सूचित करें।

Doqto
```

## doqto_pharmacy_order_refunded

- Category: **UTILITY**
- Code keys: `pharmacy_order_refunded`
- Sent when: A refund of a pharmacy order is made: cancel, items unavailable, or a support decision (PH-44, PH-51).

### English (en)

Body:

```
Your order {{1}}: Rs {{2}} is being returned to you. It usually reaches your account within 5 to 7 working days.

Doqto
```

Samples:

1. orderNumber: PH-20261128-4821
2. amountRupees: 350

Preview:

```
Your order PH-20261128-4821: Rs 350 is being returned to you. It usually reaches your account within 5 to 7 working days.

Doqto
```

### Hindi (hi)

Body:

```
आपका ऑर्डर {{1}}: Rs {{2}} आपको लौटाए जा रहे हैं। यह आम तौर पर 5 से 7 कार्यदिवस में आपके खाते में पहुँच जाता है।

Doqto
```

Samples:

1. orderNumber: PH-20261128-4821
2. amountRupees: 350

Preview:

```
आपका ऑर्डर PH-20261128-4821: Rs 350 आपको लौटाए जा रहे हैं। यह आम तौर पर 5 से 7 कार्यदिवस में आपके खाते में पहुँच जाता है।

Doqto
```

## doqto_pharmacy_items_unavailable

- Category: **UTILITY**
- Code keys: `pharmacy_items_unavailable`
- Sent when: The shop marks items of an accepted order unavailable; the patient must answer (PH-51).

### English (en)

Body:

```
Some items in your order {{1}} from {{2}} are unavailable.

Open the Doqto app within 15 minutes to accept the rest of the order or cancel it.

Doqto
```

Samples:

1. orderNumber: PH-20261128-4821
2. shopName: Sharma Medical Store

Preview:

```
Some items in your order PH-20261128-4821 from Sharma Medical Store are unavailable.

Open the Doqto app within 15 minutes to accept the rest of the order or cancel it.

Doqto
```

### Hindi (hi)

Body:

```
आपके ऑर्डर {{1}} ({{2}} से) की कुछ चीज़ें उपलब्ध नहीं हैं।

बाकी ऑर्डर स्वीकार करने या रद्द करने के लिए 15 मिनट के भीतर Doqto ऐप खोलें।

Doqto
```

Samples:

1. orderNumber: PH-20261128-4821
2. shopName: शर्मा मेडिकल स्टोर

Preview:

```
आपके ऑर्डर PH-20261128-4821 (शर्मा मेडिकल स्टोर से) की कुछ चीज़ें उपलब्ध नहीं हैं।

बाकी ऑर्डर स्वीकार करने या रद्द करने के लिए 15 मिनट के भीतर Doqto ऐप खोलें।

Doqto
```

## doqto_pharmacy_partial_fill_timed_out

- Category: **UTILITY**
- Code keys: `pharmacy_partial_fill_timed_out`
- Sent when: The patient did not answer about unavailable items in time; the order is cancelled (PH-51).

### English (en)

Body:

```
We did not hear from you about the unavailable items in order {{1}}, so it was cancelled. Rs {{2}} will be refunded to your original payment method.

Doqto
```

Samples:

1. orderNumber: PH-20261128-4821
2. amountRupees: 350

Preview:

```
We did not hear from you about the unavailable items in order PH-20261128-4821, so it was cancelled. Rs 350 will be refunded to your original payment method.

Doqto
```

### Hindi (hi)

Body:

```
ऑर्डर {{1}} की अनुपलब्ध चीज़ों पर आपका जवाब नहीं मिला, इसलिए ऑर्डर रद्द कर दिया गया। Rs {{2}} आपके मूल भुगतान माध्यम में वापस किए जाएँगे।

Doqto
```

Samples:

1. orderNumber: PH-20261128-4821
2. amountRupees: 350

Preview:

```
ऑर्डर PH-20261128-4821 की अनुपलब्ध चीज़ों पर आपका जवाब नहीं मिला, इसलिए ऑर्डर रद्द कर दिया गया। Rs 350 आपके मूल भुगतान माध्यम में वापस किए जाएँगे।

Doqto
```

## doqto_lab_request_expired

- Category: **UTILITY**
- Code keys: `lab_request_expired`
- Sent when: A lab booking request nobody answered within 24 hours expires (LB-09). Lab name, booking code and a link only: never a test name or a result.

### English (en)

Body:

```
Your request {{1}} at {{2}} was not answered within 24 hours, so it has expired.

You can book another time here: {{3}}

Doqto
```

Samples:

1. bookingCode: K7Q2MX
2. labName: City Diagnostics, Pune
3. bookingLink: https://doqto.in/lab-bookings/7Kp2Qx

Preview:

```
Your request K7Q2MX at City Diagnostics, Pune was not answered within 24 hours, so it has expired.

You can book another time here: https://doqto.in/lab-bookings/7Kp2Qx

Doqto
```

### Hindi (hi)

Body:

```
आपका अनुरोध {{1}} ({{2}}) का 24 घंटे में जवाब नहीं मिला, इसलिए यह समाप्त हो गया।

दूसरा समय यहाँ बुक कर सकते हैं: {{3}}

Doqto
```

Samples:

1. bookingCode: K7Q2MX
2. labName: सिटी डायग्नोस्टिक्स, पुणे
3. bookingLink: https://doqto.in/lab-bookings/7Kp2Qx

Preview:

```
आपका अनुरोध K7Q2MX (सिटी डायग्नोस्टिक्स, पुणे) का 24 घंटे में जवाब नहीं मिला, इसलिए यह समाप्त हो गया।

दूसरा समय यहाँ बुक कर सकते हैं: https://doqto.in/lab-bookings/7Kp2Qx

Doqto
```

## doqto_lab_booking_accepted

- Category: **UTILITY**
- Code keys: `lab_booking_accepted`
- Sent when: A lab accepts a booking request (LB-01). Code, lab name and a link only.

### English (en)

Body:

```
Your request {{1}} at {{2}} is accepted.

See the time and place here: {{3}}

Doqto
```

Samples:

1. bookingCode: K7Q2MX
2. labName: City Diagnostics, Pune
3. bookingLink: https://doqto.in/lab-bookings/7Kp2Qx

Preview:

```
Your request K7Q2MX at City Diagnostics, Pune is accepted.

See the time and place here: https://doqto.in/lab-bookings/7Kp2Qx

Doqto
```

### Hindi (hi)

Body:

```
आपका अनुरोध {{1}} (लैब {{2}}) स्वीकार हो गया है।

समय और जगह यहाँ देखें: {{3}}

Doqto
```

Samples:

1. bookingCode: K7Q2MX
2. labName: सिटी डायग्नोस्टिक्स, पुणे
3. bookingLink: https://doqto.in/lab-bookings/7Kp2Qx

Preview:

```
आपका अनुरोध K7Q2MX (लैब सिटी डायग्नोस्टिक्स, पुणे) स्वीकार हो गया है।

समय और जगह यहाँ देखें: https://doqto.in/lab-bookings/7Kp2Qx

Doqto
```

## doqto_lab_booking_rejected

- Category: **UTILITY**
- Code keys: `lab_booking_rejected`
- Sent when: A lab declines a booking request (LB-01). The reason stays in the app. Code, lab name and a link only.

### English (en)

Body:

```
Your request {{1}} at {{2}} was not accepted.

See the details here: {{3}}

Doqto
```

Samples:

1. bookingCode: K7Q2MX
2. labName: City Diagnostics, Pune
3. bookingLink: https://doqto.in/lab-bookings/7Kp2Qx

Preview:

```
Your request K7Q2MX at City Diagnostics, Pune was not accepted.

See the details here: https://doqto.in/lab-bookings/7Kp2Qx

Doqto
```

### Hindi (hi)

Body:

```
आपका अनुरोध {{1}} (लैब {{2}}) स्वीकार नहीं हुआ।

विवरण यहाँ देखें: {{3}}

Doqto
```

Samples:

1. bookingCode: K7Q2MX
2. labName: सिटी डायग्नोस्टिक्स, पुणे
3. bookingLink: https://doqto.in/lab-bookings/7Kp2Qx

Preview:

```
आपका अनुरोध K7Q2MX (लैब सिटी डायग्नोस्टिक्स, पुणे) स्वीकार नहीं हुआ।

विवरण यहाँ देखें: https://doqto.in/lab-bookings/7Kp2Qx

Doqto
```

## doqto_lab_sample_collected

- Category: **UTILITY**
- Code keys: `lab_sample_collected`
- Sent when: A lab marks the sample collected (LB-01). Code, lab name and a link only.

### English (en)

Body:

```
The sample for your request {{1}} at {{2}} has been collected.

Follow it here: {{3}}

Doqto
```

Samples:

1. bookingCode: K7Q2MX
2. labName: City Diagnostics, Pune
3. bookingLink: https://doqto.in/lab-bookings/7Kp2Qx

Preview:

```
The sample for your request K7Q2MX at City Diagnostics, Pune has been collected.

Follow it here: https://doqto.in/lab-bookings/7Kp2Qx

Doqto
```

### Hindi (hi)

Body:

```
आपके अनुरोध {{1}} का नमूना {{2}} में ले लिया गया है।

यहाँ देखें: {{3}}

Doqto
```

Samples:

1. bookingCode: K7Q2MX
2. labName: सिटी डायग्नोस्टिक्स, पुणे
3. bookingLink: https://doqto.in/lab-bookings/7Kp2Qx

Preview:

```
आपके अनुरोध K7Q2MX का नमूना सिटी डायग्नोस्टिक्स, पुणे में ले लिया गया है।

यहाँ देखें: https://doqto.in/lab-bookings/7Kp2Qx

Doqto
```

## doqto_lab_report_ready

- Category: **UTILITY**
- Code keys: `lab_report_ready`
- Sent when: A lab uploads a report for the first time (LB-01). The file is not in the message. Code, lab name and a link only.

### English (en)

Body:

```
The report for your request {{1}} at {{2}} is ready.

Open it in the Doqto app: {{3}}

Doqto
```

Samples:

1. bookingCode: K7Q2MX
2. labName: City Diagnostics, Pune
3. bookingLink: https://doqto.in/lab-bookings/7Kp2Qx

Preview:

```
The report for your request K7Q2MX at City Diagnostics, Pune is ready.

Open it in the Doqto app: https://doqto.in/lab-bookings/7Kp2Qx

Doqto
```

### Hindi (hi)

Body:

```
आपके अनुरोध {{1}} की रिपोर्ट {{2}} में तैयार है।

Doqto ऐप में खोलें: {{3}}

Doqto
```

Samples:

1. bookingCode: K7Q2MX
2. labName: सिटी डायग्नोस्टिक्स, पुणे
3. bookingLink: https://doqto.in/lab-bookings/7Kp2Qx

Preview:

```
आपके अनुरोध K7Q2MX की रिपोर्ट सिटी डायग्नोस्टिक्स, पुणे में तैयार है।

Doqto ऐप में खोलें: https://doqto.in/lab-bookings/7Kp2Qx

Doqto
```

## doqto_pharmacy_dispute_resolved

- Category: **UTILITY**
- Code keys: `pharmacy_dispute_resolved`
- Sent when: Doqto support closes a problem report on a pharmacy order (PH-51).

### English (en)

Body:

```
Doqto support has looked at your report about order {{1}}. Open the Doqto app to see the outcome.

Doqto
```

Samples:

1. orderNumber: PH-20261128-4821

Preview:

```
Doqto support has looked at your report about order PH-20261128-4821. Open the Doqto app to see the outcome.

Doqto
```

### Hindi (hi)

Body:

```
आपके ऑर्डर {{1}} की शिकायत पर Doqto सहायता ने विचार कर लिया है। नतीजा देखने के लिए Doqto ऐप खोलें।

Doqto
```

Samples:

1. orderNumber: PH-20261128-4821

Preview:

```
आपके ऑर्डर PH-20261128-4821 की शिकायत पर Doqto सहायता ने विचार कर लिया है। नतीजा देखने के लिए Doqto ऐप खोलें।

Doqto
```

## Keywords the webhook handles (INT-10)

Patients can reply **STATUS** (today's doctor status), **CANCEL** (starts a cancel confirmation) and **STOP** (turns off non-OTP WhatsApp updates; sets `whatsappOptIn: false`). Replies within 24 hours of the patient writing in are session messages and need no template.
