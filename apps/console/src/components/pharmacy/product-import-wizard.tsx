'use client';

import { PHARMACY_IMPORT_ROWS_MAX, type PharmacyImportResult } from '@doqto/shared';
import { Button } from '@doqto/ui/button';
import { Field, Input } from '@doqto/ui/input';
import { Panel } from '@doqto/ui/panel';
import { StatusChip } from '@doqto/ui/status-chip';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  buildTemplateCsv,
  checkImportFile,
  previewImport,
  readFileText,
  type ImportPreview,
  type RowProblemCode,
} from '@/lib/api/pharmacy-import-logic';
import { pharmacyProductsKey } from '@/lib/api/pharmacy-products';
import type { PharmacyStockClient } from '@/lib/api/pharmacy-stock';
import type { ProductMessageKey } from './product-messages';
import { useProductText } from './product-text';

const PREVIEW_ROWS = 10;

/** Saves the template as a file the browser downloads. */
function downloadTemplate() {
  const blob = new Blob([buildTemplateCsv()], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'doqto-pharmacy-products-template.csv';
  link.click();
  URL.revokeObjectURL(url);
}

/** Download the template, choose a file, check it, then import. Rows with problems are skipped. */
export function ProductImportWizard({
  unitId,
  client,
  onClose,
  onDone,
  localeOverride,
}: {
  unitId: string;
  client: PharmacyStockClient;
  onClose: () => void;
  onDone: (message: string) => void;
  localeOverride?: 'en' | 'hi';
}) {
  const m = useProductText(localeOverride);
  const queryClient = useQueryClient();
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState<ImportPreview>();
  const [fileError, setFileError] = useState<string>();
  const [reading, setReading] = useState(false);
  const [result, setResult] = useState<PharmacyImportResult>();
  const [failed, setFailed] = useState(false);

  const run = useMutation({
    mutationFn: (f: File) => client.importCsv(unitId, f),
    onSuccess: async (res) => {
      setFailed(false);
      setResult(res);
      onDone(m('importDone'));
      await queryClient.invalidateQueries({ queryKey: pharmacyProductsKey(unitId) });
    },
    onError: () => setFailed(true),
  });

  async function choose(chosen: File | undefined) {
    setFile(undefined);
    setPreview(undefined);
    setFileError(undefined);
    setFailed(false);
    if (!chosen) return;
    const problem = checkImportFile(chosen);
    if (problem) {
      setFileError(m(problem === 'type' ? 'importFileType' : 'importFileSize'));
      return;
    }
    setReading(true);
    try {
      const next = previewImport(await readFileText(chosen));
      setFile(chosen);
      setPreview(next);
      if (next.fileProblem) {
        setFileError(
          next.fileProblem === 'empty'
            ? m('importFileEmpty')
            : next.fileProblem === 'noRows'
              ? m('importFileNoRows')
              : next.fileProblem === 'tooManyRows'
                ? m('importFileTooMany', { rows: PHARMACY_IMPORT_ROWS_MAX })
                : m('importFileHeader', { columns: next.missingColumns.join(', ') }),
        );
      }
    } catch {
      setFileError(m('importFileEmpty'));
    } finally {
      setReading(false);
    }
  }

  function reset() {
    setFile(undefined);
    setPreview(undefined);
    setResult(undefined);
    setFileError(undefined);
    setFailed(false);
  }

  const problemRows = preview?.rows.filter((r) => r.problems.length > 0) ?? [];

  return (
    <Panel title={m('importTitle')} className="mb-4">
      <p className="mb-4 text-sm text-ink-muted">{m('importIntro')}</p>

      {result ? (
        <div className="space-y-3" role="status">
          <p className="font-semibold text-ink">{m('importDone')}</p>
          <p className="text-sm text-ink">
            {m('importResult', {
              created: result.created,
              updated: result.updated,
              skipped: result.skipped,
            })}
          </p>
          {result.errors.length > 0 && (
            <div>
              <h3 className="mb-1 text-sm font-semibold text-ink">{m('importServerErrors')}</h3>
              <ul className="space-y-1 text-sm text-ink-muted">
                {result.errors.map((e, i) => (
                  <li key={i}>
                    {m('colRow')} {e.row}
                    {e.field ? ` (${e.field})` : ''}: {e.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="flex gap-2">
            <Button variant="outline" onClick={reset}>
              {m('importAgain')}
            </Button>
            <Button variant="ghost" onClick={onClose}>
              {m('importBack')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          <section aria-labelledby="import-step-1">
            <h3 id="import-step-1" className="mb-2 text-sm font-semibold text-ink">
              {m('importStep1')}
            </h3>
            <Button variant="outline" onClick={downloadTemplate}>
              {m('importDownload')}
            </Button>
          </section>

          <section aria-labelledby="import-step-2">
            <h3 id="import-step-2" className="mb-2 text-sm font-semibold text-ink">
              {m('importStep2')}
            </h3>
            <Field
              label={m('importFile')}
              hint={m('importLimits', { rows: PHARMACY_IMPORT_ROWS_MAX })}
              error={fileError}
            >
              {({ id, describedBy, invalid }) => (
                <Input
                  id={id}
                  type="file"
                  accept=".csv,text/csv"
                  aria-describedby={describedBy}
                  aria-invalid={invalid}
                  onChange={(e) => void choose(e.target.files?.[0])}
                />
              )}
            </Field>
            {reading && (
              <p role="status" className="mt-2 text-sm text-ink-muted">
                {m('importReading')}
              </p>
            )}
          </section>

          {file && preview && !preview.fileProblem && (
            <section aria-labelledby="import-step-3">
              <h3 id="import-step-3" className="mb-2 text-sm font-semibold text-ink">
                {m('importStep3')}
              </h3>
              <p className="mb-2 text-sm text-ink" role="status">
                {m('importSummary', {
                  total: preview.rows.length,
                  valid: preview.validCount,
                  invalid: preview.invalidCount,
                })}
              </p>
              <p className="mb-1 text-xs font-medium text-ink-muted">
                {m('importPreviewTitle', { count: Math.min(PREVIEW_ROWS, preview.rows.length) })}
              </p>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[28rem] text-left text-sm">
                  <thead className="text-ink-muted">
                    <tr>
                      <th scope="col" className="py-1 pr-3 font-medium">
                        {m('colRow')}
                      </th>
                      <th scope="col" className="py-1 pr-3 font-medium">
                        {m('colName')}
                      </th>
                      <th scope="col" className="py-1 pr-3 font-medium">
                        {m('colSku')}
                      </th>
                      <th scope="col" className="py-1 font-medium">
                        {m('colResult')}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {preview.rows.slice(0, PREVIEW_ROWS).map((r) => (
                      <tr key={r.row}>
                        <td className="py-1 pr-3 text-ink-muted">{r.row}</td>
                        <td className="py-1 pr-3 text-ink">{r.values.name}</td>
                        <td className="py-1 pr-3 text-ink-muted">{r.values.sku}</td>
                        <td className="py-1">
                          <StatusChip tone={r.product ? 'success' : 'danger'}>
                            {m(r.product ? 'rowOk' : 'rowBad')}
                          </StatusChip>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {problemRows.length > 0 && (
                <div className="mt-3">
                  <h4 className="mb-1 text-sm font-semibold text-danger">
                    {m('importProblemsTitle')}
                  </h4>
                  <ul className="space-y-1 text-sm text-ink-muted">
                    {problemRows.flatMap((r) =>
                      r.problems.map((p, i) => (
                        <li key={r.row + '-' + i}>
                          {m('colRow')} {r.row}
                          {p.field ? ` (${p.field})` : ''}:{' '}
                          {m(('pf_' + (p.code satisfies RowProblemCode)) as ProductMessageKey)}
                        </li>
                      )),
                    )}
                  </ul>
                </div>
              )}

              {failed && (
                <p role="alert" className="mt-3 text-sm text-danger">
                  {m('importFailed')}
                </p>
              )}
              <div className="mt-4 flex gap-2">
                <Button
                  loading={run.isPending}
                  disabled={preview.validCount === 0}
                  onClick={() => run.mutate(file)}
                >
                  {run.isPending
                    ? m('importing')
                    : m('importConfirm', { count: preview.validCount })}
                </Button>
                <Button variant="ghost" onClick={onClose}>
                  {m('cancel')}
                </Button>
              </div>
            </section>
          )}

          {!(file && preview && !preview.fileProblem) && (
            <Button variant="ghost" onClick={onClose}>
              {m('cancel')}
            </Button>
          )}
        </div>
      )}
    </Panel>
  );
}
