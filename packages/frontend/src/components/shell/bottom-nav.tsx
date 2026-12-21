import type { IconType } from 'react-icons';
import { cn } from '@aiostreams/ui/core/styling';

export function BottomNav({
  items,
  current,
  onOpen,
}: {
  items: { id: string; label: string; icon: IconType }[];
  current: string | null;
  onOpen: (id: string) => void;
}) {
  return (
    <nav
      aria-label="Primary"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-[--border] bg-[#09090B]/95 px-2 pb-[max(0.4rem,env(safe-area-inset-bottom))] pt-1.5 backdrop-blur-xl md:hidden"
    >
      <ul
        className="grid gap-1"
        style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
      >
        {items.map(({ id, label, icon: Icon }) => {
          const active = current === id;
          return (
            <li key={id}>
              <button
                type="button"
                onClick={() => onOpen(id)}
                className={cn(
                  'flex w-full flex-col items-center gap-0.5 rounded-xl px-1 py-1.5 text-[10px] font-medium transition-colors',
                  active
                    ? 'bottom-nav-active bg-[rgba(0,122,255,0.12)] text-[#007AFF]'
                    : 'text-[--muted] hover:text-white'
                )}
              >
                <Icon className="h-5 w-5" />
                <span className="truncate">{label}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
