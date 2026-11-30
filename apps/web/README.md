# web

Next.js 16 web app for Lofibill (App Router, Tailwind CSS 4). Read `AGENTS.md` here before changing it: this Next.js version differs from older docs.

```bash
pnpm -F web dev        # http://localhost:3000
pnpm -F web build
pnpm -F web typecheck
```

The API runs on <http://localhost:5000>. Its `CORS_ORIGINS` must include this app's origin, because sessions use cookies and the API's CSRF check only trusts listed origins.
