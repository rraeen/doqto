/**
 * Words for the pharmacy categories screen (PH-19), English and Hindi. Kept next to the screen so
 * this story does not touch the shared message files; they can be merged into them later.
 */
export const categoriesMessages = {
  en: {
    title: 'Categories',
    intro:
      'Group your products. Patients see categories in this order. Hidden categories stay here but patients do not see them.',
    addLabel: 'New category name',
    addButton: 'Add category',
    saved: 'Saved.',
    loading: 'Loading…',
    loadError: 'Could not load categories. Please try again.',
    retry: 'Try again',
    saveError: 'Something went wrong. Nothing was changed.',
    emptyTitle: 'No categories yet',
    emptyHint: 'Add your first category above, for example "Pain relief".',
    limit: 'You have reached the limit of {max} categories.',
    products: '{count} products',
    hiddenTag: 'Hidden',
    moveUp: 'Move {name} up',
    moveDown: 'Move {name} down',
    rename: 'Rename',
    renameLabel: 'Category name',
    save: 'Save',
    cancel: 'Cancel',
    hide: 'Hide',
    show: 'Show',
    hideLabel: 'Hide {name} from patients',
    showLabel: 'Show {name} to patients',
    errTooShort: 'Enter at least 2 characters.',
    errTooLong: 'Use 60 characters or fewer.',
    errDuplicate: 'You already have a category with this name.',
    noShop: 'No approved pharmacy found on this account.',
  },
  hi: {
    title: 'श्रेणियाँ',
    intro:
      'अपने उत्पादों को समूहों में रखें। मरीज़ श्रेणियाँ इसी क्रम में देखते हैं। छिपाई गई श्रेणी यहाँ रहती है, पर मरीज़ों को नहीं दिखती।',
    addLabel: 'नई श्रेणी का नाम',
    addButton: 'श्रेणी जोड़ें',
    saved: 'सहेज लिया गया।',
    loading: 'लोड हो रहा है…',
    loadError: 'श्रेणियाँ लोड नहीं हो सकीं। कृपया फिर कोशिश करें।',
    retry: 'फिर कोशिश करें',
    saveError: 'कुछ गड़बड़ हो गई। कुछ भी नहीं बदला।',
    emptyTitle: 'अभी कोई श्रेणी नहीं',
    emptyHint: 'ऊपर अपनी पहली श्रेणी जोड़ें, जैसे "दर्द निवारक"।',
    limit: 'आप {max} श्रेणियों की सीमा तक पहुँच चुके हैं।',
    products: '{count} उत्पाद',
    hiddenTag: 'छिपी हुई',
    moveUp: '{name} को ऊपर ले जाएँ',
    moveDown: '{name} को नीचे ले जाएँ',
    rename: 'नाम बदलें',
    renameLabel: 'श्रेणी का नाम',
    save: 'सहेजें',
    cancel: 'रद्द करें',
    hide: 'छिपाएँ',
    show: 'दिखाएँ',
    hideLabel: '{name} को मरीज़ों से छिपाएँ',
    showLabel: '{name} को मरीज़ों को दिखाएँ',
    errTooShort: 'कम से कम 2 अक्षर लिखें।',
    errTooLong: '60 या उससे कम अक्षर लिखें।',
    errDuplicate: 'इस नाम की श्रेणी पहले से है।',
    noShop: 'इस खाते में कोई स्वीकृत फ़ार्मेसी नहीं मिली।',
  },
} as const;

export type CategoriesMessages = (typeof categoriesMessages)['en'];
export type CategoriesMessageKey = keyof CategoriesMessages;

/** Fills `{name}` style placeholders. */
export function fillMessage(text: string, vars?: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (_, k: string) => String(vars?.[k] ?? ''));
}
