# Privacy: pharmacy orders and addresses

> **Draft, not reviewed by counsel; do not publish until reviewed.** Source of rules: [ADR 0011](../../adr/0011-pharmacy-ordering.md) and [ADR 0007](../../adr/0007-no-clinical-data-phase-1.md). Items in [square brackets] are placeholders the owner and counsel must set or confirm. Story PH-93.

**Links from:** checkout address and phone step, address book (PH-42, PH-48), and a new section of the main privacy policy. The privacy policy must also say, as ADR 0007 requires, that the API runs outside India while data is stored in Mumbai. [Counsel to confirm consent wording and whether order contents count as sensitive personal data under the DPDP Act 2023.]

## English

- **What we collect for an order:** your name, delivery address, phone number, order note, the items ordered, amounts, payment status and order history. We do not collect prescriptions, reports or any other medical records through ordering.
- **Why:** to let the shop prepare and deliver your order, to take payment and refunds, to give you support, and to keep invoices and records the law requires.
- **Who sees it:** the shop you order from sees your name, address, phone and items for that order only. Doqto support and admin see orders when helping you; admin actions are logged. The payment provider receives payment details. We do not sell your data, and shops may not use it for marketing.
- **Messages:** order updates (accepted, packed, out for delivery, delivered, refunded) say only the order number and status. They never name the medicines.
- **Delivery OTP:** stored only as a hash, used once.
- **How long we keep it:** order, invoice and payment records are kept for the period tax and accounting law requires [period, placeholder; counsel and accountant to confirm]. Saved addresses stay while your account is active.
- **If you delete your account:** open orders must be completed first. Then your orders are anonymised and your saved addresses are deleted; financial records and invoices are kept for the legal period, without your identity where the law allows. [Counsel to confirm.]
- **Where data is stored:** in India (Mumbai). The API server runs outside India. [Counsel to confirm wording.]
- **Your rights and contact:** you may ask to see, correct or delete your data and may contact our grievance officer: [name and email, placeholder].

## हिंदी

> **मसौदा, वकील द्वारा समीक्षित नहीं; समीक्षा से पहले प्रकाशित न करें।** [चौकोर कोष्ठक] की बातें अस्थायी मान हैं। हिंदी पाठ का भी किसी जानकार से मिलान करवाएँ।

**लिंक कहाँ से:** चेकआउट का पता और फ़ोन चरण, एड्रेस बुक, और मुख्य गोपनीयता नीति का नया अनुभाग। ADR 0007 के अनुसार नीति में यह भी लिखना होगा कि API भारत के बाहर चलता है जबकि डेटा मुंबई में रखा जाता है।

- **ऑर्डर के लिए हम क्या लेते हैं:** आपका नाम, डिलीवरी का पता, फ़ोन नंबर, ऑर्डर नोट, मँगाई गई वस्तुएँ, राशि, भुगतान की स्थिति और ऑर्डर का इतिहास। ऑर्डर के ज़रिए हम पर्चे, रिपोर्ट या कोई अन्य चिकित्सा रिकॉर्ड नहीं लेते।
- **क्यों:** दुकान को ऑर्डर तैयार करने और पहुँचाने देने, भुगतान और रिफ़ंड लेने, आपकी सहायता करने और कानून द्वारा ज़रूरी इनवॉइस व रिकॉर्ड रखने के लिए।
- **कौन देखता है:** जिस दुकान से आप मँगाते हैं वह केवल उसी ऑर्डर के लिए आपका नाम, पता, फ़ोन और वस्तुएँ देखती है। सहायता के समय Doqto सपोर्ट और एडमिन ऑर्डर देखते हैं; एडमिन की कार्रवाइयाँ दर्ज होती हैं। पेमेंट प्रदाता को भुगतान की जानकारी मिलती है। हम आपका डेटा बेचते नहीं, और दुकानें इसे मार्केटिंग में नहीं ले सकतीं।
- **संदेश:** ऑर्डर अपडेट (स्वीकार, पैक, रास्ते में, डिलीवर, रिफ़ंड) में केवल ऑर्डर नंबर और स्थिति होती है। दवाइयों के नाम कभी नहीं लिखे जाते।
- **डिलीवरी OTP:** केवल हैश के रूप में रखा जाता है और एक बार ही चलता है।
- **कितने समय रखते हैं:** ऑर्डर, इनवॉइस और भुगतान रिकॉर्ड कर और लेखा कानून की अवधि तक रखे जाते हैं [अवधि, अस्थायी; वकील और लेखाकार पुष्टि करें]। सेव किए पते खाता चालू रहने तक रहते हैं।
- **खाता हटाने पर:** पहले खुले ऑर्डर पूरे होने चाहिए। फिर आपके ऑर्डर गुमनाम कर दिए जाते हैं और सेव किए पते मिटा दिए जाते हैं; वित्तीय रिकॉर्ड और इनवॉइस कानूनी अवधि तक, जहाँ कानून अनुमति दे वहाँ आपकी पहचान हटाकर, रखे जाते हैं। [वकील पुष्टि करें।]
- **डेटा कहाँ रखा जाता है:** भारत (मुंबई) में। API सर्वर भारत के बाहर चलता है। [वकील शब्दावली की पुष्टि करें।]
- **आपके अधिकार और संपर्क:** आप अपना डेटा देखने, सुधारने या हटाने को कह सकते हैं और हमारे शिकायत अधिकारी से संपर्क कर सकते हैं: [नाम और ईमेल, अस्थायी]।
