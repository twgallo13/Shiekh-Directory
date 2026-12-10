// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ImageUpload } from '../src/components/ImageUpload';

describe('ImageUpload component', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('renders upload button when no image', () => {
    const onUpload = vi.fn();
    render(
      <ImageUpload
        label="Test Image"
        currentUrl={null}
        onUpload={onUpload}
        maxSizeMb={5}
      />
    );

    expect(screen.getByText('Test Image')).toBeTruthy();
    expect(screen.getByText('Upload')).toBeTruthy();
    expect(screen.queryByText('Replace')).toBeNull();
  });

  it('renders replace button when image exists', () => {
    const onUpload = vi.fn();
    render(
      <ImageUpload
        label="Test Image"
        currentUrl="https://example.com/image.png"
        onUpload={onUpload}
        maxSizeMb={5}
      />
    );

    expect(screen.getByText('Replace')).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Test Image' })).toBeTruthy();
  });

  it('shows Use company default button when showUseDefault is true', () => {
    const onUpload = vi.fn();
    const onUseDefault = vi.fn();
    render(
      <ImageUpload
        label="Store photo"
        currentUrl="https://example.com/image.png"
        onUpload={onUpload}
        onUseDefault={onUseDefault}
        maxSizeMb={5}
        showUseDefault
        defaultLabel="Use company default"
      />
    );

    expect(screen.getByText('Use company default')).toBeTruthy();
  });

  it('shows confirm dialog when Use company default is clicked', async () => {
    const onUpload = vi.fn();
    const onUseDefault = vi.fn();
    render(
      <ImageUpload
        label="Store photo"
        currentUrl="https://example.com/image.png"
        onUpload={onUpload}
        onUseDefault={onUseDefault}
        maxSizeMb={5}
        showUseDefault
        defaultLabel="Use company default"
      />
    );

    fireEvent.click(screen.getByText('Use company default'));
    expect(await screen.findByRole('dialog', { name: 'Use company default' })).toBeTruthy();
    expect(screen.getByText('Use the company default instead of this store\'s custom image?')).toBeTruthy();
  });

  it('calls onUseDefault when confirm dialog is confirmed', async () => {
    const onUpload = vi.fn();
    const onUseDefault = vi.fn().mockResolvedValue(undefined);
    render(
      <ImageUpload
        label="Store photo"
        currentUrl="https://example.com/image.png"
        onUpload={onUpload}
        onUseDefault={onUseDefault}
        maxSizeMb={5}
        showUseDefault
        defaultLabel="Use company default"
      />
    );

    fireEvent.click(screen.getByText('Use company default'));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByText('Yes, use default'));
    await waitFor(() => expect(onUseDefault).toHaveBeenCalled());
  });

  it('shows error message on upload failure', async () => {
    const onUpload = vi.fn().mockRejectedValue(new Error('Upload failed'));
    render(
      <ImageUpload
        label="Test Image"
        currentUrl={null}
        onUpload={onUpload}
        maxSizeMb={5}
      />
    );

    const file = new File(['test'], 'test.png', { type: 'image/png' });
    const input = screen.getByLabelText('Test Image') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [file] });
    fireEvent.change(input);

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText('Upload failed')).toBeTruthy();
  });

  it('rejects unsupported file types', async () => {
    const onUpload = vi.fn();
    render(
      <ImageUpload
        label="Test Image"
        currentUrl={null}
        onUpload={onUpload}
        maxSizeMb={5}
      />
    );

    const file = new File(['<svg></svg>'], 'test.svg', { type: 'image/svg+xml' });
    const input = screen.getByLabelText('Test Image') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [file] });
    fireEvent.change(input);

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText("This isn't a supported image. Use a PNG, JPG or WebP.")).toBeTruthy();
    expect(onUpload).not.toHaveBeenCalled();
  });

  it('rejects files exceeding size limit', async () => {
    const onUpload = vi.fn();
    render(
      <ImageUpload
        label="Test Image"
        currentUrl={null}
        onUpload={onUpload}
        maxSizeMb={1}
      />
    );

    const bigContent = new Array(2 * 1024 * 1024).fill('x').join('');
    const file = new File([bigContent], 'test.png', { type: 'image/png' });
    const input = screen.getByLabelText('Test Image') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [file] });
    fireEvent.change(input);

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText('This file is too big. Choose one under 1 MB.')).toBeTruthy();
    expect(onUpload).not.toHaveBeenCalled();
  });

  it('disables buttons when disabled prop is true', () => {
    const onUpload = vi.fn();
    const onUseDefault = vi.fn();
    render(
      <ImageUpload
        label="Store photo"
        currentUrl="https://example.com/image.png"
        onUpload={onUpload}
        onUseDefault={onUseDefault}
        maxSizeMb={5}
        disabled
        showUseDefault
        defaultLabel="Use company default"
      />
    );

    const replaceButton = screen.getByText('Replace').closest('label')!;
    expect(replaceButton.className).toContain('cursor-not-allowed');
    const useDefaultButton = screen.getByText('Use company default').closest('button')!;
    expect(useDefaultButton.disabled).toBe(true);
  });

  it('calls onUpload with selected file', async () => {
    const onUpload = vi.fn().mockResolvedValue(undefined);
    render(
      <ImageUpload
        label="Test Image"
        currentUrl={null}
        onUpload={onUpload}
        maxSizeMb={5}
      />
    );

    const file = new File(['test'], 'test.png', { type: 'image/png' });
    const input = screen.getByLabelText('Test Image') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [file] });
    fireEvent.change(input);

    await waitFor(() => expect(onUpload).toHaveBeenCalledWith(file));
  });
});
