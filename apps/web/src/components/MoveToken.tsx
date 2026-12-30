import type { GridState, Token } from '@aigm/domain';
import { gridCellToCenterPixel, pixelToGridCell } from '@aigm/rules-pf1e';
import { useState } from 'react';
import { Modal } from './Modal.js';

export function MoveToken({
  token,
  grid,
  onMove,
}: {
  token: Token;
  grid: GridState;
  onMove: (id: string, x: number, y: number) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const cell = pixelToGridCell(token, grid);
  return (
    <>
      <button
        type="button"
        className="rounded bg-sky-900 px-2 py-1 text-xs text-sky-100"
        onClick={() => {
          setError(false);
          setOpen(true);
        }}
      >
        Move token
      </button>
      {open && (
        <Modal title={`Move token: ${token.label}`} busy={busy} onDismiss={() => setOpen(false)}>
          <form
            className="flex flex-col gap-4 rounded-xl border border-slate-600 bg-slate-900 p-5 text-sm"
            onSubmit={async (e) => {
              e.preventDefault();
              if (busy) return;
              const data = new FormData(e.currentTarget);
              const point = gridCellToCenterPixel(
                { col: Number(data.get('col')), row: Number(data.get('row')) },
                grid,
              );
              setBusy(true);
              try {
                if (await onMove(token.id, point.x, point.y)) setOpen(false);
                else setError(true);
              } finally {
                setBusy(false);
              }
            }}
          >
            <h2 className="font-bold text-amber-300">Move {token.label}</h2>
            <p>
              Grid coordinates start at 0. Current column {cell.col}, row {cell.row}.
            </p>
            {(['col', 'row'] as const).map((key) => (
              <label key={key} className="flex justify-between gap-2">
                {key === 'col' ? 'Column' : 'Row'}
                <input
                  className="w-28 rounded border border-slate-500 p-1"
                  name={key}
                  type="number"
                  min={Number.MIN_SAFE_INTEGER}
                  max={Number.MAX_SAFE_INTEGER}
                  step={1}
                  required
                  defaultValue={cell[key]}
                />
              </label>
            ))}
            {error && <p role="alert">Move failed. Check token control and connection.</p>}
            <div className="flex justify-end gap-3">
              <button type="button" disabled={busy} onClick={() => setOpen(false)}>
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded bg-amber-300 px-3 py-1 font-bold text-slate-950"
              >
                Move
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
