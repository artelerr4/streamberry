import { Button } from '@aiostreams/ui/button';
import { useNavigate } from '@tanstack/react-router';

export function IndexPage() {
  const navigate = useNavigate();

  return (
    <main className="min-h-screen flex flex-col items-center justify-center gap-8 px-6 text-center">
      <div className="flex flex-col items-center gap-4">
        <span className="sb-squircle flex h-24 w-24 items-center justify-center">
          <img
            src="/logo.png"
            alt="Streamberry"
            className="h-16 w-16 object-contain"
          />
        </span>
        <h1 className="text-3xl font-semibold tracking-tight">Streamberry</h1>
        <p className="max-w-md text-[--muted]">
          One clean list from your sources, debrid and Usenet. Configure
          Streamberry or manage this instance from the dashboard.
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-3">
        <Button
          intent="primary"
          onClick={() => {
            navigate({ to: '/stremio/configure' });
          }}
        >
          Configure
        </Button>
        <Button
          intent="primary-outline"
          onClick={() => navigate({ to: '/dashboard' })}
        >
          Dashboard
        </Button>
        <Button
          intent="gray-outline"
          onClick={() => window.open('https://streamberry.davetrd.party', '_blank')}
        >
          Documentation
        </Button>
      </div>
    </main>
  );
}
