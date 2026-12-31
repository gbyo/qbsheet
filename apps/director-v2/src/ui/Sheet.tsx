import type { ReactNode } from 'react';
import { Dialog, Heading, Modal, ModalOverlay } from 'react-aria-components';
import { useOff } from '../away';
import { Icon } from './Icon';

/** A window over the page for one small task. */
export function Sheet({
  title,
  onClose,
  wide,
  children,
}: {
  title: string;
  onClose: () => void;
  /** For a list, where a form would be narrower. */
  wide?: boolean | 'very';
  children: ReactNode;
}) {
  const off = useOff();
  return (
    <ModalOverlay
      isOpen
      isDismissable
      onOpenChange={(open) => !open && onClose()}
      className="qbs-modal-overlay"
    >
      <Modal className={`qbs-modal sheet${wide ? ' wide' : ''}${wide === 'very' ? ' very' : ''}`}>
        <Dialog className="sheet-body">
          <header>
            <Heading slot="title">{title}</Heading>
            <button type="button" className="plain-icon" aria-label="Close" onClick={onClose}>
              <Icon name="close" />
            </button>
          </header>
          {off && (
            <p className="sheet-off" role="alert">
              Not connected to the laptop. Trying again…
            </p>
          )}
          {/* What was typed stays here until the laptop is back. */}
          <div inert={off}>{children}</div>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
