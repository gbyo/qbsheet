import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import { ExportDialog } from './OperationsDialogs';

describe('ExportDialog', () => {
  test('keeps the backup available and omits forms the host cannot produce', () => {
    render(<ExportDialog onDownloadQbjBackup={vi.fn()} onClose={vi.fn()} />);

    expect(screen.getByRole('dialog', { name: 'Save a copy' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download a backup' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Download for another app (QBJ)' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Download for older apps (match-only QBJ)' }),
    ).not.toBeInTheDocument();
  });

  test('runs the selected export and closes the ordinary dialog', () => {
    const backup = vi.fn();
    const partial = vi.fn();
    const onClose = vi.fn();
    render(
      <ExportDialog
        onDownloadQbjBackup={backup}
        onDownloadPartialQbj={partial}
        onDownloadLegacyQbj={vi.fn()}
        onClose={onClose}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Download for another app (QBJ)' }));
    expect(partial).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('puts sending to the director first, without the forms its file already holds', () => {
    const send = vi.fn();
    const more = { onDownloadPartialQbj: vi.fn(), onDownloadLegacyQbj: vi.fn() };
    render(<ExportDialog onSendFile={send} onDownloadQbjBackup={vi.fn()} {...more} onClose={vi.fn()} />);
    const names = screen.getAllByRole('button').map((b) => b.textContent);
    expect(names.slice(-2)).toEqual(['Send this game to the director', 'Download a backup']);
    fireEvent.click(screen.getByRole('button', { name: 'Send this game to the director' }));
    expect(send).toHaveBeenCalledTimes(1);
  });
});
