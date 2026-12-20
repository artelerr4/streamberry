import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import type { IconType } from 'react-icons';
import { SiStremio } from 'react-icons/si';
import {
  BiBarChartAlt2,
  BiCloud,
  BiCabinet,
  BiCog,
  BiCollection,
  BiExtension,
  BiFilterAlt,
  BiDownload,
  BiGridAlt,
  BiGroup,
  BiHeart,
  BiHome,
  BiListOl,
  BiLogInCircle,
  BiLogOutCircle,
  BiPen,
  BiPalette,
  BiPlayCircle,
  BiSave,
  BiSlider,
  BiTv,
} from 'react-icons/bi';
import { cn } from '@aiostreams/ui/core/styling';
import { Button } from '@aiostreams/ui/button';
import { useDisclosure } from '@aiostreams/ui/hooks/disclosure';
import { useMediaQuery } from '@aiostreams/ui/hooks/media-query';
import { DonationModal } from '@aiostreams/ui/shared/donation-modal';
import { CommandPaletteButton } from '@/components/shared/command-palette/search-button';
import { DraftRestoreBanner } from '@/components/shared/draft-restore-banner';
import {
  DonateButton,
  NavIconButton,
  SearchButton,
  ShellHeader,
} from '@/components/shell/header';
import { NavList } from '@/components/shell/nav-list';
import { PhoneMenu } from '@/components/shell/phone-menu';
import { BottomNav } from '@/components/shell/bottom-nav';
import { Brand, ShellSidebar, SidebarFooter } from '@/components/shell/sidebar';
import {
  DownloadMenuHost,
  openDownloadMenu,
} from '@/components/menu/download-menu';
import { HealthBar } from '@/components/shell/health-bar';
import {
  activeAvatar,
  ARTSITE_EVENT,
  avatarImage,
} from '@aiostreams/ui/utils/artsite';
import { useCommandPalette } from '@/context/command-palette';
import { useConfigAuth } from '@/context/config-auth';
import { useMenu } from '@/context/menu';
import { PHONE_LAYOUT, WIDE_LAYOUT } from '@/components/shell/breakpoints';
import { useMode } from '@/context/mode';
import { useRegisterQuickAction } from '@/context/quick-actions';
import { PageWrapper } from '@/components/shared/page-wrapper';
import { useSave } from '@/context/save';
import { useSession } from '@/context/session';
import { useStatus } from '@/context/status';
import { useUserData } from '@/context/userData';
import {
  PAGE_GROUPS,
  PAGES,
  pageOfField,
  WIDE_PAGES,
  type PageId,
} from '@/lib/configure-pages';
import { configProfilesQuery } from '@/lib/queries';
import { PageBody } from './pages';
import { PageToc, useToc } from './page-toc';

const ICONS: Record<PageId, IconType> = {
  home: BiHome,
  suite: BiCabinet,
  themes: BiPalette,
  services: BiCloud,
  addons: BiExtension,
  catalogs: BiCollection,
  filters: BiFilterAlt,
  results: BiListOl,
  formatter: BiPen,
  playback: BiPlayCircle,
  profiles: BiGroup,
  stremio: SiStremio,
  app: BiTv,
  'other-apps': BiGridAlt,
  configuration: BiCog,
  advanced: BiSlider,
  stats: BiBarChartAlt2,
};

function useConfigureQuickActions(onDonate: () => void) {
  const { isSignedIn, openSignIn, openSignOut } = useConfigAuth();
  const { mode, setMode } = useMode();

  useRegisterQuickAction(
    isSignedIn
      ? {
          id: 'sign-out',
          label: 'Sign Out',
          icon: <BiLogOutCircle />,
          keywords: ['logout', 'log out'],
          onSelect: openSignOut,
        }
      : {
          id: 'sign-in',
          label: 'Sign In',
          icon: <BiLogInCircle />,
          keywords: ['login', 'log in'],
          onSelect: () => openSignIn(),
        },
    [isSignedIn, openSignIn, openSignOut]
  );

  useRegisterQuickAction(
    {
      id: 'donate',
      label: 'Donate',
      icon: <BiHeart />,
      keywords: ['support', 'sponsor'],
      onSelect: onDonate,
    },
    [onDonate]
  );

  useRegisterQuickAction(
    {
      id: 'toggle-mode',
      label:
        mode === 'pro' ? 'Switch to Simple mode' : 'Switch to Advanced mode',
      icon: <BiCog />,
      keywords: ['mode', 'pro', 'noob', 'beginner', 'advanced'],
      onSelect: () => setMode(mode === 'pro' ? 'noob' : 'pro'),
    },
    [mode, setMode]
  );
}

function useChangedPages(): ReadonlySet<PageId> {
  const { changedFields } = useUserData();
  return React.useMemo(
    () =>
      new Set(
        changedFields.flatMap((field) => {
          const page = pageOfField(field);
          return page ? [page] : [];
        })
      ),
    [changedFields]
  );
}

function PageList({
  current,
  variant,
  changed,
}: {
  current: PageId | null;
  variant: 'sidebar' | 'rows';
  changed: ReadonlySet<PageId>;
}) {
  const { pages, setPage } = useMenu();
  const groups = PAGE_GROUPS.map((group) => ({
    label: group.label,
    items: group.pages
      .filter((page) => pages.includes(page))
      .map((page) => ({
        id: page,
        title: PAGES[page].title,
        icon: ICONS[page],
        mark: changed.has(page) ? 'Unsaved changes' : undefined,
      })),
  }));
  return (
    <NavList
      groups={groups}
      current={current}
      onOpen={(page) => setPage(page as PageId)}
      variant={variant}
    />
  );
}

function ConfigureBrand() {
  const { status } = useStatus();
  const { userData, uuid } = useUserData();
  const { user } = useSession();
  const saved = useQuery({
    ...configProfilesQuery,
    enabled: !!user && !!uuid,
  }).data?.profiles.find((p) => p.uuid === uuid);
  return (
    <Brand
      logo={userData.addonLogo || '/logo.png'}
      title={userData.addonName || status?.settings?.addonName || 'Streamberry'}
      subtitle={
        !uuid ? 'Configurator' : saved?.label || saved?.alias || 'Configurator'
      }
    />
  );
}

function Footer({
  onDonate,
  donate = true,
}: {
  onDonate: () => void;
  donate?: boolean;
}) {
  const navigate = useNavigate();
  const { isSignedIn, toggleSession } = useConfigAuth();
  const { mode, setMode } = useMode();
  const { userData } = useUserData();
  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={() => setMode(mode === 'pro' ? 'noob' : 'pro')}
        className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm text-gray-300 hover:bg-[--subtle]"
      >
        <span>Pro Mode</span>
        <span
          className={
            mode === 'pro'
              ? 'h-5 w-9 rounded-full bg-[#FF1818] p-0.5'
              : 'h-5 w-9 rounded-full bg-white/10 p-0.5'
          }
        >
          <span
            className={
              mode === 'pro'
                ? 'block h-4 w-4 translate-x-4 rounded-full bg-white'
                : 'block h-4 w-4 rounded-full bg-white'
            }
          />
        </span>
      </button>
      <SidebarFooter
        items={[
          {
            label: 'Export JSON',
            icon: BiSave,
            onClick: () => {
              const safe = {
                ...userData,
                accessKey: undefined,
                services: (userData.services ?? []).map((service) => ({
                  ...service,
                  credentials: {},
                })),
              };
              const blob = new Blob([JSON.stringify(safe, null, 2)], {
                type: 'application/json',
              });
              const url = URL.createObjectURL(blob);
              const link = document.createElement('a');
              link.href = url;
              link.download = 'streamberry-config.json';
              link.click();
              URL.revokeObjectURL(url);
            },
          },
          {
            label: 'Dashboard',
            icon: BiGridAlt,
            onClick: (e) =>
              e.ctrlKey || e.metaKey
                ? window.open('/dashboard', '_blank')
                : navigate({ to: '/dashboard' }),
          },
          {
            label: 'Download Apps',
            icon: BiDownload,
            onClick: () => openDownloadMenu(),
          },
          ...(donate
            ? [{ label: 'Donate', icon: BiHeart, onClick: onDonate }]
            : []),
          {
            label: isSignedIn ? 'Sign out' : 'Sign in',
            icon: isSignedIn ? BiLogOutCircle : BiLogInCircle,
            onClick: toggleSession,
          },
        ]}
      />
    </div>
  );
}

function SaveButton({ className }: { className?: string }) {
  const { uuid, unsaved } = useUserData();
  const { handleSave, loading } = useSave();
  const { setPage } = useMenu();
  return (
    <Button
      intent={unsaved ? 'primary' : 'gray-outline'}
      rounded
      className={className}
      loading={loading}
      leftIcon={<BiSave className="h-4 w-4" />}
      onClick={() => (uuid ? handleSave() : setPage('configuration'))}
    >
      {uuid ? (unsaved ? 'Save changes' : 'Saved') : 'Create'}
    </Button>
  );
}

function SignInButton({ compact }: { compact: boolean }) {
  const { isSignedIn, openSignIn } = useConfigAuth();
  if (isSignedIn) return null;
  return compact ? (
    <button
      type="button"
      aria-label="Sign in"
      onClick={() => openSignIn()}
      className="rounded-full p-2 text-[--muted] hover:text-white"
    >
      <BiLogInCircle className="h-5 w-5" />
    </button>
  ) : (
    <Button
      intent="gray-outline"
      rounded
      leftIcon={<BiLogInCircle className="h-4 w-4" />}
      onClick={() => openSignIn()}
    >
      Sign in
    </Button>
  );
}

export function ConfigureLayout() {
  const { page, pageTab, listed, showPages, back, fadeIn, setPage } = useMenu();
  const { uuid, unsaved } = useUserData();
  const { open: openSearch } = useCommandPalette();
  const donation = useDisclosure(false);
  const drawer = useDisclosure(false);
  useConfigureQuickActions(donation.open);
  const wide = useMediaQuery(WIDE_LAYOUT);
  const phone = useMediaQuery(PHONE_LAYOUT);
  const { mode } = useMode();
  const { user } = useSession();
  const modeBadge = (
    <span
      className={
        mode === 'pro'
          ? 'rounded-full bg-[rgba(255,24,24,0.12)] px-2.5 py-1 text-xs font-semibold text-[#FF4D4D]'
          : 'rounded-full bg-white/5 px-2.5 py-1 text-xs font-semibold text-[--muted]'
      }
    >
      {mode === 'pro' ? 'Pro' : 'Simple'}
    </span>
  );
  const [avatarId, setAvatarId] = React.useState<string | null>(null);
  React.useEffect(() => {
    const sync = () => setAvatarId(activeAvatar());
    sync();
    window.addEventListener(ARTSITE_EVENT, sync);
    return () => window.removeEventListener(ARTSITE_EVENT, sync);
  }, []);
  const avatarBadge = avatarId ? (
    <img
      src={avatarImage(avatarId)}
      alt=""
      className="size-8 rounded-full object-cover ring-1 ring-[rgba(255,255,255,0.08)]"
    />
  ) : null;
  const userChip = user?.username ? (
    <span className="rounded-full border border-[rgba(255,255,255,0.08)] bg-[#18181D] px-2.5 py-1 text-xs font-medium text-white">
      {user.username}
    </span>
  ) : null;
  const changed = useChangedPages();
  const info = PAGES[page];
  const body = React.useRef<HTMLDivElement>(null);
  const toc = useToc(body, `${page}:${pageTab}:${listed}`);
  const contents = toc.length > 1;
  const width = WIDE_PAGES.includes(page)
    ? 'max-w-screen-2xl'
    : contents
      ? 'max-w-5xl xl:max-w-[76rem]'
      : 'max-w-5xl';

  const search = (
    <div className="flex">
      <CommandPaletteButton label="Search settings" onOpen={openSearch} />
    </div>
  );

  const donate = (
    <DonateButton onClick={donation.open} className={cn(phone && '-mr-2')} />
  );

  if (phone && listed) {
    return (
      <PhoneMenu
        backLabel="Home"
        onBack={back}
        brand={<ConfigureBrand />}
        trailing={donate}
      >
        {search}
        <DraftRestoreBanner />
        <PageList current={null} variant="rows" changed={changed} />
        <Footer onDonate={donation.open} donate={false} />
        <DonationModal open={donation.isOpen} onOpenChange={donation.toggle} />
        <DownloadMenuHost />
        <BottomNav
          current={null}
          onOpen={(id) => setPage(id as PageId)}
          items={[
            { id: 'suite', label: 'Suite', icon: BiCabinet },
            { id: 'services', label: 'Sources', icon: BiCloud },
            { id: 'formatter', label: 'Playback', icon: BiPlayCircle },
            { id: 'stremio', label: 'Install', icon: SiStremio },
          ]}
        />
      </PhoneMenu>
    );
  }

  return (
    <div className="flex min-h-screen">
      {!phone && (
        <ShellSidebar
          drawer={
            wide
              ? undefined
              : {
                  open: drawer.isOpen,
                  onOpenChange: (open) =>
                    open ? drawer.open() : drawer.close(),
                }
          }
          brand={<ConfigureBrand />}
          search={{ label: 'Search settings', onOpen: openSearch }}
          footer={<Footer onDonate={donation.open} />}
        >
          <PageList current={page} variant="sidebar" changed={changed} />
        </ShellSidebar>
      )}
      <main className="flex min-w-0 flex-1 flex-col">
        <ShellHeader
          width={width}
          leading={
            wide ? undefined : !phone || page === 'home' ? (
              <NavIconButton
                icon="menu"
                label="All pages"
                onClick={phone ? showPages : drawer.open}
              />
            ) : (
              <NavIconButton icon="back" label="Back" onClick={back} />
            )
          }
          title={
            phone ? (
              <ConfigureBrand />
            ) : page === 'suite' ? (
              <span className="sr-only">{info.title}</span>
            ) : (
              info.title
            )
          }
          description={phone || page === 'suite' ? undefined : info.description}
          actions={
            <>
              {avatarBadge}
              {phone && userChip}
              <SignInButton compact={!wide} />
              {phone && (
                <SearchButton label="Search settings" onClick={openSearch} />
              )}
              {phone && !avatarBadge && modeBadge}
              {!wide && !phone && donate}
              {!phone && <SaveButton />}
            </>
          }
          below={
            <>
              <HealthBar compact={phone} />
              {contents && (
                <div className="xl:hidden">
                  <PageToc entries={toc} layout="row" />
                </div>
              )}
            </>
          }
        />
        {/* Down to the bottom of the window, so a short page's slide still
            covers the one beneath it. */}
        <div
          data-slide-scope
          className={cn(
            'mx-auto flex w-full flex-1 gap-10 bg-[--background] px-4 pt-6 sm:px-8',
            phone && (uuid ? unsaved : true) ? 'pb-64' : 'pb-40',
            width
          )}
        >
          <div ref={body} className="min-w-0 flex-1 space-y-6">
            <DraftRestoreBanner />
            {phone && page !== 'suite' && (
              <div>
                <h1 className="text-2xl font-semibold tracking-tight text-white">
                  {info.title}
                </h1>
                <p className="mt-1 text-sm text-[--muted]">
                  {info.description}
                </p>
              </div>
            )}
            <PageWrapper
              key={page}
              className="space-y-6"
              {...(fadeIn ? {} : { initial: false })}
            >
              <PageBody page={page} />
            </PageWrapper>
          </div>
          {contents && (
            <aside className="hidden w-48 shrink-0 xl:block">
              <div className="sticky top-28">
                <PageToc entries={toc} layout="column" />
              </div>
            </aside>
          )}
        </div>
      </main>
      {phone && (
        <BottomNav
          current={page}
          onOpen={(id) => setPage(id as PageId)}
          items={[
            { id: 'suite', label: 'Suite', icon: BiCabinet },
            { id: 'services', label: 'Sources', icon: BiCloud },
            { id: 'formatter', label: 'Playback', icon: BiPlayCircle },
            { id: 'stremio', label: 'Install', icon: SiStremio },
          ]}
        />
      )}
      {phone && (uuid ? unsaved : true) && (
        <div
          data-slide-above
          className="fixed inset-x-0 bottom-[4.25rem] z-30 border-t border-[--border] bg-[#09090B]/95 px-4 pb-3 pt-3 backdrop-blur"
        >
          <SaveButton className="w-full" />
        </div>
      )}
      <DonationModal open={donation.isOpen} onOpenChange={donation.toggle} />
      <DownloadMenuHost />
    </div>
  );
}
