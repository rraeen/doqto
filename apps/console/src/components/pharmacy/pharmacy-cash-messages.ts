/**
 * Words for cash on delivery in the admin console (PH-101), English and Hindi: the cash step of
 * the delivery detail and the cash reconciliation screen. Kept next to the screens, like the
 * delivery fee words, so this story does not touch the shared message files.
 */
export const cashMessages = {
  en: {
    // Delivery detail
    collectTitle: 'Collect cash {amount}',
    collectNote:
      'Cash on delivery: take exactly this amount from the patient at the door, then enter it below. You hand the cash in to Doqto.',
    collectLabel: 'Cash collected (Rs)',
    collectHint: 'Type the amount you took, for example {amount}.',
    collectExact: 'The cash must be exactly {amount}.',
    collectedLine: 'Cash collected: {amount}',
    paymentCod: 'Cash on delivery',
    // Cash screen
    title: 'Cash on delivery',
    intro:
      'Cash the delivery staff collected, per person per day. Record a deposit when they hand the cash in. A shop is settled for a cash order only after its cash is deposited.',
    dateLabel: 'Day',
    loading: 'Loading the cash…',
    loadFailed: 'We could not load the cash.',
    empty: 'No cash was collected on this day.',
    colStaff: 'Staff member',
    colOrders: 'Orders',
    colCollected: 'Collected',
    colDeposited: 'Deposited',
    colOutstanding: 'Outstanding',
    colAction: 'Deposit',
    totals: 'Total',
    depositFor: 'Record deposit',
    depositTitle: 'Deposit from {name}',
    depositBody:
      'Cash outstanding for {date}: {amount}. Enter the amount received and a reference.',
    amountLabel: 'Amount received (Rs)',
    referenceLabel: 'Reference (receipt or bank reference)',
    errAmount: 'Enter the amount in rupees, for example 1250.50.',
    errMatch: 'The amount must be exactly {amount}, the cash outstanding.',
    errReference: 'Enter a reference of 3 to 64 letters, digits or - . / characters.',
    save: 'Record deposit',
    saving: 'Saving…',
    cancel: 'Cancel',
    saved: 'Deposit recorded.',
    saveFailed: 'We could not record the deposit. Check the amount and try again.',
    reference: 'Ref {ref}',
    orderNumbers: 'Waiting: {numbers}',
  },
  hi: {
    collectTitle: 'नकद लें {amount}',
    collectNote:
      'डिलीवरी पर नकद: दरवाज़े पर मरीज़ से ठीक यही रकम लें और नीचे लिखें। यह नकद आप Doqto को जमा करेंगे।',
    collectLabel: 'ली गई नकद रकम (रु)',
    collectHint: 'जो रकम ली वह लिखें, जैसे {amount}।',
    collectExact: 'नकद ठीक {amount} होनी चाहिए।',
    collectedLine: 'नकद ली गई: {amount}',
    paymentCod: 'डिलीवरी पर नकद',
    title: 'डिलीवरी पर नकद',
    intro:
      'डिलीवरी स्टाफ़ ने जो नकद ली, हर व्यक्ति और हर दिन के हिसाब से। नकद जमा होने पर जमा दर्ज करें। नकद ऑर्डर के लिए दुकान का हिसाब नकद जमा होने के बाद ही होता है।',
    dateLabel: 'दिन',
    loading: 'नकद लोड हो रही है…',
    loadFailed: 'नकद लोड नहीं हो सकी।',
    empty: 'इस दिन कोई नकद नहीं ली गई।',
    colStaff: 'स्टाफ़',
    colOrders: 'ऑर्डर',
    colCollected: 'ली गई',
    colDeposited: 'जमा',
    colOutstanding: 'बाकी',
    colAction: 'जमा',
    totals: 'कुल',
    depositFor: 'जमा दर्ज करें',
    depositTitle: '{name} की जमा',
    depositBody: '{date} की बाकी नकद: {amount}। मिली रकम और संदर्भ लिखें।',
    amountLabel: 'मिली रकम (रु)',
    referenceLabel: 'संदर्भ (रसीद या बैंक संदर्भ)',
    errAmount: 'रुपये में रकम लिखें, जैसे 1250.50।',
    errMatch: 'रकम ठीक {amount} होनी चाहिए, यानी बाकी नकद।',
    errReference: '3 से 64 अक्षर, अंक या - . / वाला संदर्भ लिखें।',
    save: 'जमा दर्ज करें',
    saving: 'सहेजा जा रहा है…',
    cancel: 'रद्द करें',
    saved: 'जमा दर्ज हो गई।',
    saveFailed: 'जमा दर्ज नहीं हो सकी। रकम जाँचकर फिर कोशिश करें।',
    reference: 'संदर्भ {ref}',
    orderNumbers: 'बाकी: {numbers}',
  },
} as const;

export type CashMessageKey = keyof (typeof cashMessages)['en'];
