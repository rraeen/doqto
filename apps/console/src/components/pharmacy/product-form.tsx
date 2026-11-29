'use client';

import { isApiError } from '@doqto/api-client';
import {
  PHARMACY_GST_PERCENTS,
  PHARMACY_PRODUCT_FORMS,
  PHARMACY_PRODUCT_IMAGES_MAX,
  type PharmacyCategory,
  type PharmacyProduct,
  type ValidationIssue,
} from '@doqto/shared';
import { Button } from '@doqto/ui/button';
import { Checkbox } from '@doqto/ui/checkbox';
import { Field, Input, Textarea, inputClass } from '@doqto/ui/input';
import { Panel } from '@doqto/ui/panel';
import { StatusChip } from '@doqto/ui/status-chip';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { PharmacyProductsClient } from '@/lib/api/pharmacy-products';
import { pharmacyProductsKey } from '@/lib/api/pharmacy-products';
import {
  checkImage,
  draftOf,
  emptyDraft,
  problemsFromIssues,
  toCreateRequest,
  toUpdateRequest,
  validateDraft,
  type DraftProblems,
  type FieldProblem,
  type ProductDraft,
} from '@/lib/api/pharmacy-products-logic';
import type { ProductMessageKey } from './product-messages';
import { useProductText, type ProductText } from './product-text';

const PROBLEM_KEYS: Record<Exclude<FieldProblem['code'], 'server'>, ProductMessageKey> = {
  nameShort: 'errNameShort',
  nameLong: 'errNameLong',
  mrpInvalid: 'errMrp',
  priceInvalid: 'errPrice',
  priceAboveMrp: 'errPriceAboveMrp',
  hsnInvalid: 'errHsn',
  stockInvalid: 'errStock',
  lowStockInvalid: 'errLowStock',
  gstInvalid: 'errGst',
  skuInvalid: 'errSku',
  tooLong: 'errTooLong',
};

const problemText = (p: FieldProblem | undefined, m: ProductText): string | undefined =>
  !p ? undefined : p.code === 'server' ? p.message : m(PROBLEM_KEYS[p.code]);

/** Add a product, or edit one (when `product` is given). Pictures upload after the product is saved. */
export function ProductForm({
  unitId,
  client,
  categories,
  product,
  onDone,
  onCancel,
  localeOverride,
}: {
  unitId: string;
  client: PharmacyProductsClient;
  categories: readonly PharmacyCategory[];
  product?: PharmacyProduct;
  onDone: (message: { ok: boolean; text: string }) => void;
  onCancel: () => void;
  localeOverride?: 'en' | 'hi';
}) {
  const m = useProductText(localeOverride);
  const queryClient = useQueryClient();
  const isNew = !product;
  const [draft, setDraft] = useState<ProductDraft>(product ? draftOf(product) : emptyDraft());
  const [problems, setProblems] = useState<DraftProblems>({});
  const [formError, setFormError] = useState<string>();
  const [images, setImages] = useState<string[]>(product?.images ?? []);
  const [pending, setPending] = useState<File[]>([]);
  const [imageError, setImageError] = useState<string>();
  const set = (patch: Partial<ProductDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const text = (field: keyof ProductDraft) => ({
    value: draft[field] as string,
    onChange: (e: { target: { value: string } }) => set({ [field]: e.target.value }),
  });

  const removeImage = useMutation({
    mutationFn: (index: number) => client.removeImage(unitId, product!.id, index),
    onSuccess: (updated) => setImages(updated.images),
    onError: () => setFormError(m('saveError')),
  });

  const save = useMutation({
    mutationFn: async () => {
      const saved = product
        ? await client.update(unitId, product.id, toUpdateRequest(draft))
        : await client.create(unitId, toCreateRequest(draft));
      let failedPictures = false;
      for (const file of pending) {
        try {
          await client.addImage(unitId, saved.id, file);
        } catch {
          failedPictures = true;
        }
      }
      return { failedPictures };
    },
    onSuccess: async ({ failedPictures }) => {
      await queryClient.invalidateQueries({ queryKey: pharmacyProductsKey(unitId) });
      onDone(
        failedPictures
          ? { ok: false, text: m('savedPicturesFailed') }
          : { ok: true, text: m('saved') },
      );
    },
    onError: (err) => {
      if (isApiError(err, 'VALIDATION_FAILED')) {
        const issues = (err.details.issues ?? []) as ValidationIssue[];
        const found = problemsFromIssues(issues);
        if (Object.keys(found).length > 0) {
          setProblems(found);
          return;
        }
      }
      setFormError(m('saveError'));
    },
  });

  function submit() {
    setFormError(undefined);
    const found = validateDraft(draft, isNew);
    setProblems(found);
    if (Object.keys(found).length === 0) save.mutate();
  }

  function addFiles(files: FileList | null) {
    setImageError(undefined);
    let count = images.length + pending.length;
    const accepted: File[] = [];
    for (const file of Array.from(files ?? [])) {
      const problem = checkImage(file, count);
      if (problem) {
        setImageError(
          problem === 'type'
            ? m('errImgType')
            : problem === 'size'
              ? m('errImgSize')
              : m('errImgLimit', { max: PHARMACY_PRODUCT_IMAGES_MAX }),
        );
        continue;
      }
      accepted.push(file);
      count += 1;
    }
    if (accepted.length) setPending((p) => [...p, ...accepted]);
  }

  const total = images.length + pending.length;
  const err = (f: keyof DraftProblems) => problemText(problems[f], m);

  return (
    <Panel title={m(isNew ? 'formAdd' : 'formEdit')} className="mb-4">
      <form
        className="grid gap-4 sm:grid-cols-2"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Field label={m('fName')} error={err('name')} className="sm:col-span-2">
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              aria-invalid={invalid}
              maxLength={200}
              autoFocus
              {...text('name')}
            />
          )}
        </Field>
        <Field label={m('fBrand')} error={err('brand')}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              aria-invalid={invalid}
              {...text('brand')}
            />
          )}
        </Field>
        <Field label={m('fGeneric')} error={err('generic')}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              aria-invalid={invalid}
              {...text('generic')}
            />
          )}
        </Field>
        <Field label={m('fStrength')} error={err('strength')}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              aria-invalid={invalid}
              {...text('strength')}
            />
          )}
        </Field>
        <Field label={m('fForm')}>
          {({ id }) => (
            <select
              id={id}
              className={inputClass}
              value={draft.form}
              onChange={(e) => set({ form: e.target.value as ProductDraft['form'] })}
            >
              {PHARMACY_PRODUCT_FORMS.map((f) => (
                <option key={f} value={f}>
                  {m(('form_' + f) as ProductMessageKey)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={m('fPack')} error={err('packSize')}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              aria-invalid={invalid}
              {...text('packSize')}
            />
          )}
        </Field>
        <Field label={m('category')}>
          {({ id }) => (
            <select
              id={id}
              className={inputClass}
              value={draft.categoryId}
              onChange={(e) => set({ categoryId: e.target.value })}
            >
              <option value="">{m('noCategory')}</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={m('fMrp')} error={err('mrp')}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              inputMode="decimal"
              aria-describedby={describedBy}
              aria-invalid={invalid}
              {...text('mrp')}
            />
          )}
        </Field>
        <Field label={m('fPrice')} error={err('price')}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              inputMode="decimal"
              aria-describedby={describedBy}
              aria-invalid={invalid}
              {...text('price')}
            />
          )}
        </Field>
        <Field label={m('fGst')} error={err('gstPercent')}>
          {({ id }) => (
            <select
              id={id}
              className={inputClass}
              value={draft.gstPercent}
              onChange={(e) => set({ gstPercent: e.target.value })}
            >
              {PHARMACY_GST_PERCENTS.map((g) => (
                <option key={g} value={String(g)}>
                  {g}%
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={m('fHsn')} error={err('hsn')}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              inputMode="numeric"
              aria-describedby={describedBy}
              aria-invalid={invalid}
              {...text('hsn')}
            />
          )}
        </Field>
        {isNew ? (
          <Field label={m('fStock')} error={err('stock')}>
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                inputMode="numeric"
                aria-describedby={describedBy}
                aria-invalid={invalid}
                {...text('stock')}
              />
            )}
          </Field>
        ) : (
          <Field label={m('fStockEdit')}>
            {({ id }) => <Input id={id} value={draft.stock} readOnly disabled />}
          </Field>
        )}
        <Field label={m('fLowStock')} error={err('lowStockAt')}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              inputMode="numeric"
              aria-describedby={describedBy}
              aria-invalid={invalid}
              {...text('lowStockAt')}
            />
          )}
        </Field>
        <Field label={m('fSku')} error={err('sku')}>
          {({ id, describedBy, invalid }) => (
            <Input id={id} aria-describedby={describedBy} aria-invalid={invalid} {...text('sku')} />
          )}
        </Field>
        <Field label={m('fDescription')} error={err('description')} className="sm:col-span-2">
          {({ id, describedBy, invalid }) => (
            <Textarea
              id={id}
              aria-describedby={describedBy}
              aria-invalid={invalid}
              {...text('description')}
            />
          )}
        </Field>

        <div className="sm:col-span-2">
          <Checkbox
            checked={draft.prescriptionRequired}
            onChange={(e) => set({ prescriptionRequired: e.target.checked })}
            label={m('fRx')}
          />
          {draft.prescriptionRequired && (
            <p role="note" className="ml-8 text-sm text-warning">
              {m('rxNotice')}
            </p>
          )}
          <Checkbox
            checked={draft.active}
            disabled={Boolean(product?.adminHidden)}
            onChange={(e) => set({ active: e.target.checked })}
            label={m('fActive')}
          />
          {product?.adminHidden && (
            <p role="note" className="ml-8 text-sm text-danger">
              {m('adminHiddenFormNote', { reason: product.adminHidden.reason })}
            </p>
          )}
        </div>

        <fieldset className="sm:col-span-2">
          <legend className="text-sm font-medium text-ink">{m('imgTitle')}</legend>
          <p className="text-xs text-ink-muted">
            {m('imgHint', { max: PHARMACY_PRODUCT_IMAGES_MAX })}
          </p>
          <ul className="mt-2 flex flex-wrap gap-3">
            {images.map((url, i) => (
              <li key={url} className="w-24 space-y-1">
                {/* eslint-disable-next-line @next/next/no-img-element -- shop pictures come from storage URLs */}
                <img
                  src={url}
                  alt={m('imgAlt', { n: i + 1 })}
                  className="size-24 rounded-md object-cover"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  loading={removeImage.isPending && removeImage.variables === i}
                  onClick={() => removeImage.mutate(i)}
                >
                  {m('imgRemove', { n: i + 1 })}
                </Button>
              </li>
            ))}
            {pending.map((file, i) => (
              <li key={file.name + i} className="w-24 space-y-1 text-xs text-ink-muted">
                <p className="break-words">{file.name}</p>
                <StatusChip tone="info">{m('imgPending')}</StatusChip>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setPending((p) => p.filter((_, j) => j !== i))}
                >
                  {m('imgRemove', { n: images.length + i + 1 })}
                </Button>
              </li>
            ))}
          </ul>
          {total < PHARMACY_PRODUCT_IMAGES_MAX && (
            <label className="mt-2 inline-block text-sm font-medium text-brand-700">
              <span className="sr-only">{m('imgAdd')}</span>
              <input
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp"
                aria-label={m('imgAdd')}
                className="text-sm"
                onChange={(e) => {
                  addFiles(e.target.files);
                  e.target.value = '';
                }}
              />
            </label>
          )}
          {imageError && (
            <p role="alert" className="mt-1 text-sm text-danger">
              {imageError}
            </p>
          )}
        </fieldset>

        {formError && (
          <p role="alert" className="text-sm text-danger sm:col-span-2">
            {formError}
          </p>
        )}
        <div className="flex gap-2 sm:col-span-2">
          <Button type="submit" loading={save.isPending}>
            {m('save')}
          </Button>
          <Button type="button" variant="ghost" onClick={onCancel}>
            {m('cancel')}
          </Button>
        </div>
      </form>
    </Panel>
  );
}
