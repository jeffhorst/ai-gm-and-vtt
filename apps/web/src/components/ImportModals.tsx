import type { PendingRollRequest } from '@aigm/domain';
import { useState } from 'react';
import { type GridDetectionResult, detectSquareGridFromImageData } from '../lib/grid-detect.js';
import { Modal } from './Modal.js';

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const str = String(reader.result ?? '');
      const comma = str.indexOf(',');
      resolve(comma >= 0 ? str.slice(comma + 1) : str);
    };
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

/* ===========================
 * 1. Hero Lab .por Import Modal
 * =========================== */
interface PorImportModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onImport: (payload: {
    porBase64: string;
    avatarBase64?: string;
    avatarMimeType?: string;
    avatarFilename?: string;
    backgroundText?: string;
  }) => Promise<void>;
}

export function PorImportModal({ open, onClose, onImport }: PorImportModalProps) {
  const [porFile, setPorFile] = useState<File | null>(null);
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [bgFile, setBgFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async () => {
    if (!porFile) {
      setError('Please select a Hero Lab .por portfolio file.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const porBase64 = await fileToBase64(porFile);
      const avatarBase64 = avatarFile ? await fileToBase64(avatarFile) : undefined;
      const backgroundText = bgFile ? await bgFile.text() : undefined;
      await onImport({
        porBase64,
        avatarBase64,
        avatarMimeType: avatarFile?.type || 'image/jpeg',
        avatarFilename: avatarFile?.name,
        backgroundText,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Import Hero Lab (.por) Character" busy={busy} onDismiss={onClose}>
      <div className="mx-auto w-full max-w-md rounded-xl border border-slate-700 bg-slate-900 p-4 text-xs shadow-2xl">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-bold text-amber-300">Import Hero Lab (.por) Character</h2>
          <button
            type="button"
            disabled={busy}
            aria-label="Close"
            onClick={onClose}
            className="text-slate-400 hover:text-white"
          >
            ✕
          </button>
        </div>

        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-slate-300">
            Hero Lab Portfolio (.por) *
            <input
              type="file"
              accept=".por,.zip"
              onChange={(e) => setPorFile(e.target.files?.[0] ?? null)}
              className="rounded border border-slate-700 bg-slate-950 p-1.5 text-slate-200"
            />
          </label>
          <label className="flex flex-col gap-1 text-slate-300">
            Character Portrait (.jpg / .png, optional)
            <input
              type="file"
              accept="image/*"
              onChange={(e) => setAvatarFile(e.target.files?.[0] ?? null)}
              className="rounded border border-slate-700 bg-slate-950 p-1.5 text-slate-200"
            />
          </label>
          <label className="flex flex-col gap-1 text-slate-300">
            Backstory & Lore (.txt / .md, optional)
            <input
              type="file"
              accept=".txt,.md"
              onChange={(e) => setBgFile(e.target.files?.[0] ?? null)}
              className="rounded border border-slate-700 bg-slate-950 p-1.5 text-slate-200"
            />
          </label>

          {error && (
            <div className="rounded border border-rose-500/40 bg-rose-950/40 p-2 text-rose-200">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="rounded bg-slate-800 px-3 py-1.5 text-slate-300 hover:bg-slate-700"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSubmit()}
              className="rounded bg-amber-500 px-3 py-1.5 font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-40"
            >
              {busy ? 'Importing...' : 'Import to Campaign'}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

/* ===================================================
 * 2. Battlemap Upload + Auto Grid Detection Modal
 * =================================================== */
interface MapUploadModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onApplyMap: (payload: {
    name: string;
    mimeType: string;
    dataBase64: string;
    widthPx: number;
    heightPx: number;
    cellSizePx: number;
    offsetX: number;
    offsetY: number;
  }) => Promise<void>;
}

export function MapUploadModal({ open, onClose, onApplyMap }: MapUploadModalProps) {
  const [file, setFile] = useState<File | null>(null);
  const [dims, setDims] = useState<{ width: number; height: number } | null>(null);
  const [detected, setDetected] = useState<GridDetectionResult | null>(null);
  const [cellSizePx, setCellSizePx] = useState(70);
  const [offsetX, setOffsetX] = useState(0);
  const [offsetY, setOffsetY] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSelectFile = (nextFile: File | null) => {
    setFile(nextFile);
    setDetected(null);
    setError(null);
    if (!nextFile) return;

    const url = URL.createObjectURL(nextFile);
    const img = new Image();
    img.onload = () => {
      setDims({ width: img.naturalWidth, height: img.naturalHeight });
      // Sample up to 960px wide for fast, accurate grid detection
      const scale = Math.min(1, 960 / Math.max(1, img.naturalWidth));
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0, w, h);
        const data = ctx.getImageData(0, 0, w, h).data;
        const result = detectSquareGridFromImageData(data, w, h);
        if (result) {
          const fullCell = Math.round(result.cellSizePx / scale);
          const fullOx = Math.round(result.offsetX / scale);
          const fullOy = Math.round(result.offsetY / scale);
          setDetected({
            cellSizePx: fullCell,
            offsetX: fullOx,
            offsetY: fullOy,
            confidence: result.confidence,
          });
          setCellSizePx(fullCell);
          setOffsetX(fullOx);
          setOffsetY(fullOy);
        }
      }
      URL.revokeObjectURL(url);
    };
    img.onerror = () => {
      setError('Could not decode image file.');
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  const handleUpload = async () => {
    if (!file || !dims) return;
    setBusy(true);
    setError(null);
    try {
      const dataBase64 = await fileToBase64(file);
      await onApplyMap({
        name: file.name,
        mimeType: file.type || 'image/png',
        dataBase64,
        widthPx: dims.width,
        heightPx: dims.height,
        cellSizePx,
        offsetX,
        offsetY,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Upload 2D Battlemap & Auto-Detect Grid" busy={busy} onDismiss={onClose}>
      <div className="mx-auto w-full max-w-md rounded-xl border border-slate-700 bg-slate-900 p-4 text-xs shadow-2xl">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-bold text-amber-300">
            Upload 2D Battlemap & Auto-Detect Grid
          </h2>
          <button
            type="button"
            disabled={busy}
            aria-label="Close"
            onClick={onClose}
            className="text-slate-400 hover:text-white"
          >
            ✕
          </button>
        </div>

        <div className="flex flex-col gap-3">
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => handleSelectFile(e.target.files?.[0] ?? null)}
            className="rounded border border-slate-700 bg-slate-950 p-1.5 text-slate-200"
          />

          {dims && (
            <div className="rounded border border-slate-800 bg-slate-950/70 p-2 text-[11px] text-slate-300">
              Image:{' '}
              <strong>
                {dims.width} × {dims.height} px
              </strong>
              {detected ? (
                <div className="mt-1 text-emerald-300">
                  Auto-detected grid: <strong>{detected.cellSizePx} px</strong> (offset{' '}
                  {detected.offsetX}, {detected.offsetY} • confidence{' '}
                  {Math.round(detected.confidence * 100)}%)
                </div>
              ) : (
                <div className="mt-1 text-slate-400">
                  No strong baked grid detected — tune square size manually below.
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-3 gap-2">
            <label className="flex flex-col gap-1 text-slate-400">
              Cell Size (px)
              <input
                type="number"
                min={20}
                max={300}
                value={cellSizePx}
                onChange={(e) => setCellSizePx(Number(e.target.value) || 70)}
                className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-100"
              />
            </label>
            <label className="flex flex-col gap-1 text-slate-400">
              Offset X
              <input
                type="number"
                value={offsetX}
                onChange={(e) => setOffsetX(Number(e.target.value) || 0)}
                className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-100"
              />
            </label>
            <label className="flex flex-col gap-1 text-slate-400">
              Offset Y
              <input
                type="number"
                value={offsetY}
                onChange={(e) => setOffsetY(Number(e.target.value) || 0)}
                className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-100"
              />
            </label>
          </div>

          {error && (
            <div className="rounded border border-rose-500/40 bg-rose-950/40 p-2 text-rose-200">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="rounded bg-slate-800 px-3 py-1.5 text-slate-300 hover:bg-slate-700"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!file || !dims || busy}
              onClick={() => void handleUpload()}
              className="rounded bg-amber-500 px-3 py-1.5 font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-40"
            >
              {busy ? 'Uploading...' : 'Apply Map to Scene'}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

/* ===================================================
 * 3. Physical Die-Face Entry Modal (with 1-Click Digital Fallback)
 * =================================================== */
interface PhysicalRollModalProps {
  readonly request: PendingRollRequest | null;
  readonly onClose: () => void;
  readonly onSubmitFaces: (request: PendingRollRequest, faces: number[]) => Promise<void>;
}

export function PhysicalRollModal({ request, onClose, onSubmitFaces }: PhysicalRollModalProps) {
  const [faceInput, setFaceInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!request) return null;

  const expectedCount = request.diceSides.length;
  const maxDie = request.diceSides[0] ?? 20;

  const submit = async (faces: number[]) => {
    setBusy(true);
    setError(null);
    try {
      await onSubmitFaces(request, faces);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Roll submission failed');
    } finally {
      setBusy(false);
    }
  };

  const handlePhysicalSubmit = () => {
    const parsed = faceInput
      .split(/[\s,]+/)
      .map((s) => Number.parseInt(s.trim(), 10))
      .filter((n) => Number.isFinite(n));
    if (parsed.length !== expectedCount) {
      setError(`Enter ${expectedCount} die face value(s) (1..${maxDie}).`);
      return;
    }
    void submit(parsed);
  };

  const handleDigitalFallback = () => {
    const rolled = request.diceSides.map((s) => Math.floor(Math.random() * s) + 1);
    void submit(rolled);
  };

  return (
    <Modal title="Physical Die-Face Entry" busy={busy} onDismiss={onClose}>
      <div className="mx-auto w-full max-w-sm rounded-xl border border-amber-500/50 bg-slate-900 p-4 text-xs shadow-2xl">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-sm font-bold text-amber-300">Physical Die-Face Entry</h2>
          <button
            type="button"
            disabled={busy}
            aria-label="Close"
            onClick={onClose}
            className="text-slate-400 hover:text-white"
          >
            ✕
          </button>
        </div>

        <div className="rounded border border-slate-800 bg-slate-950/70 p-2.5">
          <div className="font-semibold text-slate-100">{request.label}</div>
          <div className="mt-1 text-[11px] text-slate-400">
            Roll{' '}
            <strong className="text-amber-200">
              {request.diceSides.map((s) => `d${s}`).join(' + ')}
            </strong>{' '}
            {request.modifierTotal >= 0
              ? `+ ${request.modifierTotal}`
              : `- ${Math.abs(request.modifierTotal)}`}
            {request.targetDc !== null ? ` (Target DC/AC ${request.targetDc})` : ''}
          </div>
        </div>

        <div className="mt-3 flex flex-col gap-2">
          <label className="flex flex-col gap-1 text-slate-300">
            Enter your physical die face{expectedCount > 1 ? 's (comma-separated)' : ''} (1–{maxDie}
            ):
            <input
              type="text"
              value={faceInput}
              disabled={busy}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.repeat && !busy) {
                  event.preventDefault();
                  handlePhysicalSubmit();
                }
              }}
              onChange={(e) => setFaceInput(e.target.value)}
              className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-sm text-amber-200"
            />
          </label>

          {error && (
            <div className="rounded border border-rose-500/40 bg-rose-950/40 p-2 text-rose-200">
              {error}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={handleDigitalFallback}
              className="rounded bg-slate-800 px-2.5 py-1.5 text-sky-300 hover:bg-slate-700"
            >
              🎲 Roll Digitally
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handlePhysicalSubmit}
              className="rounded bg-amber-500 px-3 py-1.5 font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-40"
            >
              {busy ? 'Recording...' : 'Submit Physical Die'}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
