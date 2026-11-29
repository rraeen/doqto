'use client';

import { Button } from '@doqto/ui/button';
import { Checkbox } from '@doqto/ui/checkbox';
import { Field, Input } from '@doqto/ui/input';
import { Panel } from '@doqto/ui/panel';
import { Switch } from '@doqto/ui/switch';
import { useMutation } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { setPharmacyOpen } from '@/lib/api/pharmacy-shop';
import { ShopScreen, errorText, type ShopEditor } from './shop-editor';
import { DAYS, type ShopForm, type ShopFormField } from './shop-form';
import { useShopText, type ShopTextKey } from './shop-text';

/** Open or closed, opening hours, delivery, pickup and cash on delivery. */
export function ShopSettingsScreen() {
  const t = useShopText();
  return (
    <ShopScreen title={t('settings.title')} description={t('settings.description')}>
      {(editor) => <Sections editor={editor} />}
    </ShopScreen>
  );
}

type AmountField = 'feeRupees' | 'freeAboveRupees' | 'minOrderRupees' | 'etaMinutes' | 'radiusKm';

function Sections({ editor }: { editor: ShopEditor }) {
  const t = useShopText();
  const { form, errors, update } = editor;
  const err = (field: ShopFormField) => errorText(errors, field, t);

  const amount = (
    key: AmountField,
    field: ShopFormField,
    label: ShopTextKey,
    hint?: ShopTextKey,
  ) => (
    <Field label={t(label)} hint={hint && t(hint)} error={err(field)}>
      {(ids) => (
        <Input
          id={ids.id}
          inputMode="decimal"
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
      <OpenPanel editor={editor} />

      <Panel title={t('settings.hoursPanel')} description={t('settings.hoursHint')}>
        <HoursEditor form={form} update={update} />
        {err('hours') && (
          <p role="alert" className="mt-3 text-sm text-danger">
            {err('hours')}
          </p>
        )}
      </Panel>

      <Panel title={t('settings.deliveryPanel')}>
        <Checkbox
          label={t('settings.deliveryOn')}
          checked={form.deliveryEnabled}
          onChange={(e) => update({ deliveryEnabled: e.target.checked })}
        />
        <div className="mt-4 space-y-4">
          <fieldset className="space-y-1">
            <legend className="text-sm font-medium text-ink">{t('settings.areaType')}</legend>
            {(['pincodes', 'radius'] as const).map((type) => (
              <label key={type} className="flex min-h-tap items-center gap-3 text-sm text-ink">
                <input
                  type="radio"
                  name="areaType"
                  className="size-5 accent-brand-600"
                  checked={form.areaType === type}
                  onChange={() => update({ areaType: type })}
                />
                {t(type === 'pincodes' ? 'settings.byPincodes' : 'settings.byRadius')}
              </label>
            ))}
          </fieldset>
          {form.areaType === 'pincodes' ? (
            <Field
              label={t('settings.pincodes')}
              hint={t('settings.pincodesHint')}
              error={err('pincodes')}
            >
              {(ids) => (
                <Input
                  id={ids.id}
                  aria-describedby={ids.describedBy}
                  aria-invalid={ids.invalid}
                  value={form.pincodes}
                  onChange={(e) => update({ pincodes: e.target.value })}
                />
              )}
            </Field>
          ) : (
            amount('radiusKm', 'radiusKm', 'settings.radiusKm', 'settings.radiusHint')
          )}
          {err('location') && (
            <p role="alert" className="text-sm text-danger">
              {err('location')}
            </p>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <p className="text-sm font-medium text-ink">{t('settings.fee')}</p>
              <p className="mt-1 text-sm text-ink" data-testid="fee-set-by-doqto">
                {t('settings.feeSetByDoqto')}
              </p>
              <p className="mt-1 text-xs text-ink-muted">{t('settings.feeSetByDoqtoHint')}</p>
            </div>
            {amount('freeAboveRupees', 'freeAbove', 'settings.freeAbove', 'settings.freeAboveHint')}
            {amount('minOrderRupees', 'minOrder', 'settings.minOrder')}
            {amount('etaMinutes', 'eta', 'settings.eta')}
            <Field
              label={t('settings.cutoff')}
              hint={t('settings.cutoffHint')}
              error={err('cutoff')}
            >
              {(ids) => (
                <Input
                  id={ids.id}
                  type="time"
                  aria-describedby={ids.describedBy}
                  aria-invalid={ids.invalid}
                  value={form.cutoffTime}
                  onChange={(e) => update({ cutoffTime: e.target.value })}
                />
              )}
            </Field>
          </div>
        </div>
      </Panel>

      <Panel title={t('settings.receivePanel')}>
        <Checkbox
          label={t('settings.pickup')}
          checked={form.pickupEnabled}
          onChange={(e) => update({ pickupEnabled: e.target.checked })}
        />
        <Checkbox
          label={t('settings.cod')}
          checked={form.codEnabled}
          onChange={(e) => update({ codEnabled: e.target.checked })}
        />
        {err('pickup') && (
          <p role="alert" className="mt-2 text-sm text-danger">
            {err('pickup')}
          </p>
        )}
      </Panel>
    </>
  );
}

/** The open / closed switch saves at once, apart from the form. */
function OpenPanel({ editor }: { editor: ShopEditor }) {
  const t = useShopText();
  const [failed, setFailed] = useState(false);
  const toggle = useMutation({
    mutationFn: (isOpen: boolean) => setPharmacyOpen(editor.unitId, isOpen),
    onSuccess: (saved) => {
      setFailed(false);
      editor.setSaved(saved);
    },
    onError: () => setFailed(true),
  });
  const open = editor.shop.isOpen;
  return (
    <Panel title={t('settings.openPanel')} description={t('settings.openHint')}>
      <div className="flex items-center gap-4">
        <Switch
          checked={open}
          disabled={toggle.isPending}
          aria-label={t(open ? 'settings.openOn' : 'settings.openOff')}
          onCheckedChange={(next) => toggle.mutate(next)}
        />
        <span className="text-sm font-medium text-ink">
          {t(open ? 'settings.openOn' : 'settings.openOff')}
        </span>
      </div>
      {failed && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {t('saveFailed')}
        </p>
      )}
    </Panel>
  );
}

function HoursEditor({
  form,
  update,
}: {
  form: ShopForm;
  update: (patch: Partial<ShopForm>) => void;
}) {
  const t = useShopText();
  const setDay = (day: number, sessions: ShopForm['hours'][number]) =>
    update({ hours: form.hours.map((s, i) => (i === day ? sessions : s)) });
  return (
    <ul className="divide-y divide-line">
      {DAYS.map((day) => {
        const sessions = form.hours[day] ?? [];
        const name = t(('settings.day.d' + day) as ShopTextKey);
        return (
          <li key={day} className="flex flex-wrap items-center gap-3 py-2">
            <span className="w-28 text-sm font-medium text-ink">{name}</span>
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
              {sessions.length === 0 && (
                <span className="text-sm text-ink-muted">{t('settings.closed')}</span>
              )}
              {sessions.map((s, i) => (
                <span key={i} className="flex items-center gap-2">
                  <Input
                    type="time"
                    className="w-36"
                    aria-label={t('settings.start', { day: name })}
                    value={s.start}
                    onChange={(e) =>
                      setDay(
                        day,
                        sessions.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)),
                      )
                    }
                  />
                  <span aria-hidden>–</span>
                  <Input
                    type="time"
                    className="w-36"
                    aria-label={t('settings.end', { day: name })}
                    value={s.end}
                    onChange={(e) =>
                      setDay(
                        day,
                        sessions.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)),
                      )
                    }
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={t('settings.removeSession', { day: name })}
                    onClick={() =>
                      setDay(
                        day,
                        sessions.filter((_, j) => j !== i),
                      )
                    }
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </Button>
                </span>
              ))}
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setDay(day, [...sessions, { start: '09:00', end: '21:00' }])}
            >
              <Plus className="size-4" aria-hidden />
              {t('settings.addSession')}
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
