/**
 * The restricted-drug block (ADR 0011, rule 2): Schedule H, H1 and X medicines cannot be listed.
 * This is the ONE place the list lives. It is a safety net, not proof of compliance: the shop stays
 * responsible for what it lists, counsel confirms the schedules and the list, and a name that
 * matches is refused with a message that does not repeat the list.
 *
 * Keywords are lower case, whole words or phrases (a keyword matches only between word edges, so
 * "codeine" blocks "Codeine Phosphate 15 mg" but not a name that merely contains those letters).
 * Add to this array; nothing else needs to change.
 */
export const RESTRICTED_DRUG_KEYWORDS: readonly string[] = [
  // Schedule X and narcotic or psychotropic substances
  'morphine',
  'fentanyl',
  'methadone',
  'pethidine',
  'oxycodone',
  'hydrocodone',
  'codeine',
  'buprenorphine',
  'tramadol',
  'tapentadol',
  'ketamine',
  'methylphenidate',
  'amphetamine',
  'secobarbital',
  'phenobarbital',
  'phenobarbitone',
  'pentazocine',
  // Schedule H1 (sedatives, anti-TB and reserve antibiotics)
  'alprazolam',
  'diazepam',
  'lorazepam',
  'clonazepam',
  'nitrazepam',
  'zolpidem',
  'midazolam',
  'chlordiazepoxide',
  'rifampicin',
  'rifampin',
  'isoniazid',
  'pyrazinamide',
  'ethambutol',
  'ofloxacin',
  'levofloxacin',
  'moxifloxacin',
  'cefixime',
  'ceftriaxone',
  'cefpodoxime',
  'linezolid',
  'meropenem',
  'imipenem',
  // Schedule H (common prescription-only medicines)
  'amoxicillin',
  'amoxycillin',
  'ampicillin',
  'azithromycin',
  'clarithromycin',
  'erythromycin',
  'ciprofloxacin',
  'norfloxacin',
  'doxycycline',
  'metronidazole',
  'cefuroxime',
  'cefadroxil',
  'cephalexin',
  'clindamycin',
  'gentamicin',
  'insulin',
  'metformin',
  'glimepiride',
  'gliclazide',
  'atorvastatin',
  'rosuvastatin',
  'amlodipine',
  'telmisartan',
  'losartan',
  'atenolol',
  'metoprolol',
  'warfarin',
  'clopidogrel',
  'prednisolone',
  'dexamethasone',
  'methylprednisolone',
  'levothyroxine',
  'sildenafil',
  'tadalafil',
  'pantoprazole',
  'omeprazole',
  'ondansetron',
  'sertraline',
  'fluoxetine',
  'escitalopram',
  'amitriptyline',
  'olanzapine',
  'risperidone',
  'quetiapine',
  'haloperidol',
  'carbamazepine',
  'phenytoin',
  'valproate',
  'levetiracetam',
  'salbutamol',
  'montelukast',
  'furosemide',
  'spironolactone',
  'tamoxifen',
  'methotrexate',
  'finasteride',
  'isotretinoin',
  'misoprostol',
  'mifepristone',
  'oxytocin',
];

/** Shown to the shop. It names the problem, never the matching word or the list. */
export const RESTRICTED_DRUG_MESSAGE =
  'This looks like a prescription-only medicine (Schedule H, H1 or X). Doqto does not allow these to be listed. If this is not one, change the name and try again.';

const normalise = (text: string): string =>
  ' ' +
  text
    .toLowerCase()
    .normalize('NFKD')
    // "Metformin500" is "metformin 500": a strength stuck to the name must not hide it.
    .replace(/([a-z])(\d)|(\d)([a-z])/g, '$1$3 $2$4')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim() +
  ' ';

const PADDED = RESTRICTED_DRUG_KEYWORDS.map((k) => ' ' + normalise(k).trim() + ' ');

/** True when the name, brand or generic name of a product matches the block list. */
export function isRestrictedDrug(fields: {
  name?: string | null;
  brand?: string | null;
  generic?: string | null;
}): boolean {
  const text = [fields.name, fields.brand, fields.generic]
    .filter((v): v is string => typeof v === 'string' && v.trim() !== '')
    .map(normalise);
  return text.some((t) => PADDED.some((k) => t.includes(k)));
}
