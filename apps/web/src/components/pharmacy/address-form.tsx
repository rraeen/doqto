'use client';

import { MY_ADDRESSES_MAX, type PharmacyAddress, type ValidationIssue } from '@doqto/shared';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Field, Input } from '@/components/ui/input';
import { PhoneInput } from '@/components/ui/phone-input';
import { useI18n } from '@/i18n/provider';
import { isApiError } from '@/lib/api/errors';
import {
  draftOfAddress,
  emptyAddressDraft,
  problemsFromAddressIssues,
  toCreateAddressRequest,
  toUpdateAddressRequest,
  validateAddressDraft,
  type AddressDraft,
  type AddressField,
  type AddressProblem,
  type AddressProblems,
} from '@/lib/address-logic';
import { useCreateAddress, useUpdateAddress } from '@/lib/addresses';

const PROBLEM_KEYS = {
  label: 'pharmacy.addresses.errLabel',
  name: 'pharmacy.addresses.errName',
  phone: 'pharmacy.addresses.errPhone',
  line1: 'pharmacy.addresses.errLine1',
  city: 'pharmacy.addresses.errCity',
  state: 'pharmacy.addresses.errState',
  pincode: 'pharmacy.addresses.errPincode',
  tooLong: 'pharmacy.addresses.errTooLong',
} as const;

/**
 * Add an address, or edit one. The first address is saved as the default whatever the checkbox
 * says; turning the current default off is not offered (make another the default instead).
 */
export function AddressForm({
  address,
  isFirst = false,
  onSaved,
  onCancel,
}: {
  /** When set, the form edits this address. */
  address?: PharmacyAddress;
  /** There are no saved addresses yet: this one becomes the default. */
  isFirst?: boolean;
  onSaved: (saved: PharmacyAddress) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const create = useCreateAddress();
  const update = useUpdateAddress();
  const [draft, setDraft] = useState<AddressDraft>(
    address ? draftOfAddress(address) : emptyAddressDraft(isFirst),
  );
  const [problems, setProblems] = useState<AddressProblems>({});
  const [formError, setFormError] = useState<string>();
  const pending = create.isPending || update.isPending;
  const set = (patch: Partial<AddressDraft>) => setDraft((d) => ({ ...d, ...patch }));

  const text = (p: AddressProblem | undefined): string | undefined =>
    !p ? undefined : p.code === 'server' ? p.message : t(PROBLEM_KEYS[p.code]);

  const fail = (err: unknown) => {
    if (isApiError(err, 'VALIDATION_FAILED')) {
      const found = problemsFromAddressIssues(err.details.issues as ValidationIssue[] | undefined);
      const defaultOff = (err.details.issues as ValidationIssue[] | undefined)?.some(
        (i) => i.path === 'isDefault',
      );
      if (Object.keys(found).length > 0) return setProblems(found);
      if (defaultOff) return setFormError(t('pharmacy.addresses.errDefaultOff'));
    }
    if (isApiError(err, 'CONFLICT')) {
      return setFormError(
        /up to/.test(err.message)
          ? t('pharmacy.addresses.errLimit', { max: MY_ADDRESSES_MAX })
          : t('pharmacy.addresses.errChanged'),
      );
    }
    setFormError(t('pharmacy.addresses.errGeneric'));
  };

  function submit() {
    setFormError(undefined);
    const found = validateAddressDraft(draft);
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    if (address) {
      update.mutate(
        { id: address.id, body: toUpdateAddressRequest(draft, address) },
        { onSuccess: onSaved, onError: fail },
      );
    } else {
      create.mutate(toCreateAddressRequest(draft), { onSuccess: onSaved, onError: fail });
    }
  }

  const field = (
    f: AddressField,
    label: string,
    extra: { className?: string; autoComplete?: string } = {},
  ) => (
    <Field label={label} error={text(problems[f])} className={extra.className}>
      {({ id, describedBy, invalid }) => (
        <Input
          id={id}
          aria-describedby={describedBy}
          aria-invalid={invalid}
          autoComplete={extra.autoComplete}
          inputMode={f === 'pincode' ? 'numeric' : undefined}
          maxLength={f === 'pincode' ? 6 : undefined}
          value={draft[f as keyof AddressDraft] as string}
          onChange={(e) =>
            set({ [f]: f === 'pincode' ? e.target.value.replace(/\D/g, '') : e.target.value })
          }
        />
      )}
    </Field>
  );

  return (
    <form
      noValidate
      className="neu-card grid gap-4 rounded-3xl p-5 sm:grid-cols-2 [&_input]:scroll-mb-32"
      aria-label={t(address ? 'pharmacy.addresses.formEdit' : 'pharmacy.addresses.formAdd')}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <h2 className="text-lg font-semibold text-ink sm:col-span-2">
        {t(address ? 'pharmacy.addresses.formEdit' : 'pharmacy.addresses.formAdd')}
      </h2>
      {field('label', t('pharmacy.addresses.fLabel'))}
      {field('name', t('pharmacy.addresses.fName'), { autoComplete: 'name' })}
      <Field label={t('pharmacy.addresses.fPhone')} error={text(problems.phone)}>
        {({ id, describedBy, invalid }) => (
          <PhoneInput
            id={id}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            defaultDigits={draft.phone}
            onValueChange={(_e164, digits) => set({ phone: digits })}
          />
        )}
      </Field>
      {field('pincode', t('pharmacy.addresses.fPincode'), { autoComplete: 'postal-code' })}
      {field('line1', t('pharmacy.addresses.fLine1'), {
        className: 'sm:col-span-2',
        autoComplete: 'address-line1',
      })}
      {field('line2', t('pharmacy.addresses.fLine2'), {
        className: 'sm:col-span-2',
        autoComplete: 'address-line2',
      })}
      {field('city', t('pharmacy.addresses.fCity'), { autoComplete: 'address-level2' })}
      {field('state', t('pharmacy.addresses.fState'), { autoComplete: 'address-level1' })}

      <div className="sm:col-span-2">
        <Checkbox
          checked={draft.isDefault}
          // The current default cannot be switched off here, and the first address is always the default.
          disabled={isFirst || Boolean(address?.isDefault)}
          onChange={(e) => set({ isDefault: e.target.checked })}
          label={t('pharmacy.addresses.fDefault')}
        />
      </div>

      {formError && (
        <p role="alert" className="text-sm text-danger sm:col-span-2">
          {formError}
        </p>
      )}
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" loading={pending}>
          {t('pharmacy.addresses.save')}
        </Button>
        <Button type="button" variant="ghost" disabled={pending} onClick={onCancel}>
          {t('pharmacy.addresses.cancel')}
        </Button>
      </div>
    </form>
  );
}
