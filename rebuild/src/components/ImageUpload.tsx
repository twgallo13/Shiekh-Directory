import { useRef, useState } from 'react';
import { Upload, X, RefreshCw } from 'lucide-react';
import { Dialog } from './Dialog';

interface ImageUploadProps {
  label: string;
  currentUrl: string | null;
  onUpload: (file: File) => Promise<void>;
  onRemove?: () => Promise<void>;
  onUseDefault?: () => Promise<void>;
  maxSizeMb: number;
  disabled?: boolean;
  showRemove?: boolean;
  showUseDefault?: boolean;
  defaultLabel?: string;
}

const ACCEPTED_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

export function ImageUpload({
  label,
  currentUrl,
  onUpload,
  onRemove,
  onUseDefault,
  maxSizeMb,
  disabled = false,
  showRemove = false,
  showUseDefault = false,
  defaultLabel = 'Use company default',
}: ImageUploadProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [confirmDefault, setConfirmDefault] = useState(false);

  const handleFileSelect = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    if (!ACCEPTED_TYPES.includes(file.type)) {
      setError("This isn't a supported image. Use a PNG, JPG or WebP.");
      return;
    }

    const maxBytes = maxSizeMb * 1024 * 1024;
    if (file.size > maxBytes) {
      setError(`This file is too big. Choose one under ${maxSizeMb} MB.`);
      return;
    }

    setError(null);
    setUploading(true);
    try {
      await onUpload(file);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Upload failed';
      setError(message);
    } finally {
      setUploading(false);
      if (inputRef.current) {
        inputRef.current.value = '';
      }
    }
  };

  const handleRemove = async () => {
    if (!onRemove) return;
    setConfirmRemove(false);
    setUploading(true);
    try {
      await onRemove();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Remove failed';
      setError(message);
    } finally {
      setUploading(false);
    }
  };

  const handleUseDefault = async () => {
    if (!onUseDefault) return;
    setConfirmDefault(false);
    setUploading(true);
    try {
      await onUseDefault();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to use default';
      setError(message);
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="border border-gray-200 rounded-lg p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h4 className="font-medium text-gray-900">{label}</h4>
      </div>

      {currentUrl && (
        <div className="relative">
          <img
            src={currentUrl}
            alt={label}
            className="w-full max-w-xs h-auto rounded-lg border border-gray-200"
          />
        </div>
      )}

      {error && (
        <p className="text-sm text-red-600" role="alert">{error}</p>
      )}

      <div className="flex flex-wrap gap-2">
        <input
          ref={inputRef}
          type="file"
          accept=".png,.jpg,.jpeg,.webp"
          onChange={handleFileSelect}
          disabled={disabled || uploading}
          className="hidden"
          id={`upload-${label.toLowerCase().replace(/\s+/g, '-')}`}
        />
        <label
          htmlFor={`upload-${label.toLowerCase().replace(/\s+/g, '-')}`}
          className={`min-h-[44px] px-4 py-2 rounded-lg border font-medium inline-flex items-center gap-2 cursor-pointer ${
            disabled || uploading
              ? 'bg-gray-100 text-gray-400 cursor-not-allowed border-gray-200'
              : 'bg-white text-gray-900 hover:bg-gray-50 border-gray-300'
          }`}
        >
          {uploading ? (
            <>
              <RefreshCw className="w-4 h-4 animate-spin" />
              Uploading...
            </>
          ) : currentUrl ? (
            <>
              <RefreshCw className="w-4 h-4" />
              Replace
            </>
          ) : (
            <>
              <Upload className="w-4 h-4" />
              Upload
            </>
          )}
        </label>

        {showRemove && currentUrl && onRemove && (
          <button
            type="button"
            onClick={() => setConfirmRemove(true)}
            disabled={disabled || uploading}
            className="min-h-[44px] px-4 py-2 rounded-lg border border-gray-300 font-medium text-gray-700 hover:bg-gray-50 inline-flex items-center gap-2 disabled:bg-gray-100 disabled:text-gray-400"
          >
            <X className="w-4 h-4" />
            Remove
          </button>
        )}

        {showUseDefault && currentUrl && onUseDefault && (
          <button
            type="button"
            onClick={() => setConfirmDefault(true)}
            disabled={disabled || uploading}
            className="min-h-[44px] px-4 py-2 rounded-lg border border-gray-300 font-medium text-gray-700 hover:bg-gray-50 disabled:bg-gray-100 disabled:text-gray-400"
          >
            {defaultLabel}
          </button>
        )}
      </div>

      <p className="text-sm text-gray-500">
        PNG, JPG or WebP. Max {maxSizeMb} MB. Images are resized to fit 1600×1600 and kept under 900 KB.
      </p>

      <Dialog
        isOpen={confirmRemove}
        onClose={() => setConfirmRemove(false)}
        title="Remove image"
        size="sm"
        footer={
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => setConfirmRemove(false)}
              className="flex-1 py-2.5 border border-gray-300 rounded-lg font-medium min-h-[44px]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleRemove}
              className="flex-1 py-2.5 bg-red-600 text-white rounded-lg font-medium min-h-[44px]"
            >
              Yes, remove
            </button>
          </div>
        }
      >
        <p className="text-gray-600">Remove this image? This can be undone within 7 days.</p>
      </Dialog>

      <Dialog
        isOpen={confirmDefault}
        onClose={() => setConfirmDefault(false)}
        title={defaultLabel}
        size="sm"
        footer={
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => setConfirmDefault(false)}
              className="flex-1 py-2.5 border border-gray-300 rounded-lg font-medium min-h-[44px]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleUseDefault}
              className="flex-1 py-2.5 bg-blue-600 text-white rounded-lg font-medium min-h-[44px]"
            >
              Yes, use default
            </button>
          </div>
        }
      >
        <p className="text-gray-600">Use the company default instead of this store's custom image?</p>
      </Dialog>
    </div>
  );
}
