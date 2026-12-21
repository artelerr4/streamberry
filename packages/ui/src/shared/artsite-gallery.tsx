import React from 'react';
import {
  activeAvatar,
  activeTheme,
  applyAvatar,
  applyTheme,
  ARTSITE_EVENT,
  avatarImage,
  fetchArtsiteCatalog,
  resolveArtsiteUrl,
  type ArtsiteCatalog,
} from '../utils/artsite';

function useArtsiteChoice() {
  const [theme, setTheme] = React.useState<string | null>(null);
  const [avatar, setAvatar] = React.useState<string | null>(null);
  React.useEffect(() => {
    const sync = () => {
      setTheme(activeTheme());
      setAvatar(activeAvatar());
    };
    sync();
    window.addEventListener(ARTSITE_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(ARTSITE_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);
  return { theme, avatar };
}

export function ArtsiteGallery({ embedded = false }: { embedded?: boolean }) {
  const { theme, avatar } = useArtsiteChoice();
  const [catalog, setCatalog] = React.useState<ArtsiteCatalog | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    fetchArtsiteCatalog()
      .then((data) => {
        if (!cancelled) setCatalog(data);
      })
      .catch(() => {
        if (!cancelled) setError('The theme gallery did not answer.');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (error) {
    return (
      <p className="rounded-[16px] border border-[rgba(255,255,255,0.08)] bg-[#111114] p-4 text-sm text-[#FF4D4D]">
        {error}
      </p>
    );
  }
  if (!catalog) {
    return (
      <p className="text-sm text-[--muted]">Loading themes and avatars…</p>
    );
  }
  if (!catalog.configured) {
    return (
      <div className="rounded-[16px] border border-[rgba(255,255,255,0.08)] bg-[#111114] p-5">
        {!embedded && (
          <p className="text-base font-semibold text-white">Themes & Avatars</p>
        )}
        <p
          className={
            embedded ? 'text-sm text-[--muted]' : 'mt-2 text-sm text-[--muted]'
          }
        >
          The art gallery is not connected on this server. Default Obsidian
          stays on until Thiatro Plugins (thiatro-plugins.davetrd.party) is configured.
        </p>
        <button
          type="button"
          className="mt-4 rounded-full border border-[rgba(255,255,255,0.08)] bg-[#18181D] px-3 py-1.5 text-xs font-medium text-white"
          onClick={() => applyTheme(null)}
        >
          Default Obsidian
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          {!embedded && (
            <h2 className="text-2xl font-semibold tracking-tight text-white">
              Themes & Avatars
            </h2>
          )}
          <p
            className={
              embedded
                ? 'text-sm text-[--muted]'
                : 'mt-1 text-sm text-[--muted]'
            }
          >
            Live from Thiatro Plugins (thiatro-plugins.davetrd.party)
            {catalog.updatedAt ? ` · ${catalog.updatedAt}` : ''}
          </p>
        </div>
        <button
          type="button"
          className="rounded-full border border-[rgba(255,255,255,0.08)] bg-[#18181D] px-3 py-1.5 text-xs font-medium text-white"
          onClick={() => applyTheme(null)}
        >
          Default Obsidian
        </button>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {catalog.themes.map((item) => {
          const active = theme === item.slug;
          const preview = resolveArtsiteUrl(
            item.previewThumbUrl || item.previewUrl
          );
          return (
            <article
              key={item.slug}
              className="overflow-hidden rounded-[16px] border border-[rgba(255,255,255,0.08)] bg-[#111114]"
            >
              <div className="aspect-video bg-[#18181D]">
                {preview ? (
                  <img
                    src={preview}
                    alt=""
                    className="h-full w-full object-cover"
                  />
                ) : null}
              </div>
              <div className="space-y-3 p-4">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-base font-semibold text-white">
                    {item.name}
                  </h3>
                  <div className="flex shrink-0 gap-1.5">
                    {item.featured && (
                      <span className="rounded-full bg-[rgba(255,24,24,0.12)] px-2 py-0.5 text-[11px] font-medium text-[#FF4D4D]">
                        Featured
                      </span>
                    )}
                    {item.version && (
                      <span className="rounded-full bg-white/5 px-2 py-0.5 font-mono text-[11px] text-[--muted]">
                        v{item.version}
                      </span>
                    )}
                  </div>
                </div>
                {item.description && (
                  <p className="line-clamp-3 text-xs text-[--muted]">
                    {item.description}
                  </p>
                )}
                <button
                  type="button"
                  className={
                    active
                      ? 'rounded-full bg-[rgba(16,204,70,0.14)] px-3 py-1.5 text-xs font-medium text-[#34E065]'
                      : 'rounded-full bg-[#FF1818] px-3 py-1.5 text-xs font-medium text-white'
                  }
                  onClick={() => applyTheme(item.slug)}
                >
                  {active ? 'Active' : 'Apply Theme'}
                </button>
              </div>
            </article>
          );
        })}
      </div>

      <div>
        <h3 className="text-lg font-semibold text-white">Avatars</h3>
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
          {catalog.avatars.map((item) => {
            const active = avatar === item.id;
            return (
              <article
                key={item.id}
                className="rounded-[16px] border border-[rgba(255,255,255,0.08)] bg-[#111114] p-3"
              >
                <img
                  src={
                    item.imageUrl
                      ? resolveArtsiteUrl(item.imageUrl)
                      : avatarImage(item.id)
                  }
                  alt=""
                  className="mx-auto size-16 rounded-full object-cover"
                />
                <p className="mt-2 truncate text-center text-sm font-medium text-white">
                  {item.name}
                </p>
                <button
                  type="button"
                  className={
                    active
                      ? 'mt-2 w-full rounded-full bg-[rgba(16,204,70,0.14)] px-3 py-1.5 text-xs font-medium text-[#34E065]'
                      : 'mt-2 w-full rounded-full bg-[#FF1818] px-3 py-1.5 text-xs font-medium text-white'
                  }
                  onClick={() => applyAvatar(item.id)}
                >
                  {active ? 'Active' : 'Use Avatar'}
                </button>
              </article>
            );
          })}
        </div>
      </div>
    </div>
  );
}
