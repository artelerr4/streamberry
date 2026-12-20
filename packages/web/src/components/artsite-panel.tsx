import React from 'react';
import { Modal } from '@aiostreams/ui/modal';
import { ArtsiteGallery } from '@aiostreams/ui/shared/artsite-gallery';

export const OPEN_THEMES_EVENT = 'streamberry-open-themes';

export function openThemesPanel() {
  window.dispatchEvent(new Event(OPEN_THEMES_EVENT));
}

export function ArtsitePanelHost() {
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(OPEN_THEMES_EVENT, show);
    return () => window.removeEventListener(OPEN_THEMES_EVENT, show);
  }, []);
  return (
    <Modal
      open={open}
      onOpenChange={setOpen}
      title="Themes & Avatars"
      contentClass="max-h-[85vh] w-[min(64rem,calc(100vw-1.5rem))] max-w-5xl overflow-y-auto bg-[#09090B] p-5"
    >
      <ArtsiteGallery embedded />
    </Modal>
  );
}
