'use client';

import { Field, Input, Textarea } from '@doqto/ui/input';
import { Panel } from '@doqto/ui/panel';
import { ShopScreen, errorText } from './shop-editor';
import type { ShopForm, ShopFormField } from './shop-form';
import { useShopText, type ShopTextKey } from './shop-text';

type TextField = {
  [K in keyof ShopForm]: ShopForm[K] extends string ? K : never;
}[keyof ShopForm];

/** The shop's own details: name, phone, address, map pin, GST. Licence and commission are read-only. */
export function ShopProfileScreen() {
  const t = useShopText();
  return (
    <ShopScreen title={t('profile.title')} description={t('profile.description')}>
      {({ shop, form, errors, update }) => {
        const err = (field: ShopFormField) => errorText(errors, field, t);
        const text = (
          key: TextField,
          field: ShopFormField,
          label: ShopTextKey,
          hint?: ShopTextKey,
        ) => (
          <Field label={t(label)} hint={hint && t(hint)} error={err(field)}>
            {(ids) => (
              <Input
                id={ids.id}
                aria-describedby={ids.describedBy}
                aria-invalid={ids.invalid}
                value={form[key]}
                onChange={(e) => update({ [key]: e.target.value })}
              />
            )}
          </Field>
        );
        return (
          <>
            {shop.suspension && (
              <p role="alert" className="rounded-md border border-danger p-3 text-sm text-danger">
                {t('profile.suspendedBanner', { reason: shop.suspension.reason })}
              </p>
            )}
            <Panel title={t('profile.shopPanel')}>
              <div className="grid gap-4 sm:grid-cols-2">
                {text('name', 'name', 'profile.name')}
                {text('phone', 'phone', 'profile.phone', 'profile.phoneHint')}
              </div>
              <Field label={t('profile.about')} error={err('about')} className="mt-4">
                {(ids) => (
                  <Textarea
                    id={ids.id}
                    aria-describedby={ids.describedBy}
                    aria-invalid={ids.invalid}
                    value={form.about}
                    onChange={(e) => update({ about: e.target.value })}
                  />
                )}
              </Field>
            </Panel>

            <Panel title={t('profile.addressPanel')}>
              <div className="grid gap-4 sm:grid-cols-2">
                {text('addressLine', 'addressLine', 'profile.addressLine')}
                {text('area', 'area', 'profile.area')}
                {text('city', 'city', 'profile.city')}
                {text('state', 'state', 'profile.state')}
                {text('pincode', 'pincode', 'profile.pincode')}
              </div>
            </Panel>

            <Panel title={t('profile.mapPanel')} description={t('profile.mapHint')}>
              <div className="grid gap-4 sm:grid-cols-2">
                {text('lat', 'location', 'profile.lat')}
                {text('lng', 'location', 'profile.lng')}
              </div>
            </Panel>

            <Panel title={t('profile.legalPanel')}>
              <div className="grid gap-4 sm:grid-cols-2">
                {text('gstNumber', 'gstNumber', 'profile.gst')}
                <Field label={t('profile.licence')} hint={t('profile.licenceHint')}>
                  {(ids) => (
                    <Input
                      id={ids.id}
                      aria-describedby={ids.describedBy}
                      value={shop.licence.number}
                      readOnly
                    />
                  )}
                </Field>
              </div>
              <p className="mt-4 text-sm text-ink-muted">
                {t('profile.commission')}:{' '}
                {t('profile.commissionValue', { percent: shop.commissionPercent })}
              </p>
            </Panel>
          </>
        );
      }}
    </ShopScreen>
  );
}
