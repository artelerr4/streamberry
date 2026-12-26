import React from 'react';
import { DownloadIcon, PaletteIcon } from 'lucide-react';
import { FaChevronRight } from 'react-icons/fa';
import { GlowCard } from '@/components/shared/glow-card';
import { cn } from '@aiostreams/ui/core/styling';
import { openDownloadMenu } from '@/components/menu/download-menu';

interface ResourceRowProps {
  href?: string;
  onClick?: () => void;
  icon: React.ReactNode;
  label: string;
  hint: string;
}

function ResourceRow({ href, onClick, icon, label, hint }: ResourceRowProps) {
  const className = cn(
    'group flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-gray-800/70'
  );

  const content = (
    <>
      <span className="shrink-0 text-gray-500 transition-colors group-hover:text-gray-300">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-gray-200">{label}</span>
        <span className="block truncate text-xs text-gray-500">{hint}</span>
      </span>
      <FaChevronRight className="h-3 w-3 shrink-0 text-gray-600 transition-colors group-hover:text-gray-400" />
    </>
  );

  return href ? (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={className}
    >
      {content}
    </a>
  ) : (
    <button type="button" onClick={onClick} className={className}>
      {content}
    </button>
  );
}

/** Only links that go somewhere real: Thiatro Plugins and the in-app Download menu. */
export function Resources() {
  return (
    <GlowCard className="p-5">
      <h3 className="mb-3 text-base font-semibold text-white">
        Help &amp; resources
      </h3>
      <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
        <ResourceRow
          href="https://github.com/artelerr4/streamberry"
          icon={<PaletteIcon className="h-4 w-4" />}
          label="Thiatro Plugins"
          hint="Themes, avatars, formatters, badges & filters"
        />
        <ResourceRow
          onClick={() => openDownloadMenu()}
          icon={<DownloadIcon className="h-4 w-4" />}
          label="Downloads"
          hint="Apps for every screen"
        />
      </div>
    </GlowCard>
  );
}
