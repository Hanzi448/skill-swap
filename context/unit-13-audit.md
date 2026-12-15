# Unit 13 local audit evidence

## Scope and limitations

16 December 2026. This records local checks for unit 13, not a production-readiness certification. The development database contained 30 synthetic members, one synthetic administrator, 50 skills and 100 posts. Existing integration and real-data browser flows are recorded in the progress tracker. Vercel, production database connectivity, production email and job scheduling remain unit 14 work.

## Accessibility and responsive checks

Using Edge with axe-core 4.14.1, scanned the home, sign-in, marketplace, profile, matches, sessions and admin pages at 360, 768 and 1440 CSS pixels in light and dark themes, signed in as the demo administrator. The first scan identified a wordmark accessible-name mismatch on each sampled page and horizontal overflow on the marketplace-shell pages at 768px. Updated the shared header wrapping and wordmark markup. The follow-up scan reported no violations in the tested WCAG 2 A/AA and 2.1 A/AA and 2.2 AA rule tags and no document overflow on those combinations. This automated scan does not establish WCAG conformance or cover every state, screen reader, keyboard path, text scaling level or device.

Edge, Chrome and Playwright Firefox each displayed seven sampled pages at the same three widths without document overflow or header links extending beyond the viewport. These were headless desktop browsers, not physical-device or touch-gesture tests. A 768px marketplace screenshot was visually inspected after the header change. The browser regression test also checks 641px and 900px boundaries.

## Demo-scale performance

One client, serial requests, five measured warm runs per endpoint after a warm-up. Against a local production build on the seeded development database, responses for `/`, `/marketplace`, `/login`, public post and member lists and a UTC availability-filtered member search each took 4–36 ms in these samples. A matching request was measured separately against the local development server at 88–155 ms in five warm runs.

A second check used five concurrent local requests per batch for ten batches after a warm-up: public post listing had a 205 ms p95 and 291 ms maximum, while availability-filtered member search had a 76 ms p95 and 80 ms maximum. All sampled requests returned 200. These are local request timings for a small demo dataset, not browser rendering, sustained load, cloud latency or production measurements. They meet the two-second target for the sampled requests only.

## Security

`npm audit --omit=dev` reported five high-severity findings in the `prisma@7.10.0` CLI dependency tree: `deepmerge-ts`, `effect` and `mysql2` advisories. The application uses PostgreSQL; this observation does not prove whether the other reported vulnerabilities are reachable. npm proposed updating the pinned Prisma CLI to 7.10.1; Hanzala declined that upgrade, so the findings remain unresolved. See the [deepmerge-ts](https://github.com/advisories/GHSA-ggr8-5vv4-36mx), [effect](https://github.com/advisories/GHSA-7589-6fvf-x4pw), [mysql2 authentication](https://github.com/advisories/GHSA-3f6p-5ww8-9rcr) and [mysql2 decompression](https://github.com/advisories/GHSA-rgwj-5xj2-c3m3) advisories. Production reachability and deployment implications remain to be assessed.

The existing integration suite exercises authentication, authorization, origin checks, token handling, SQL-like search input and rejected HTML. This is not a penetration test. The documented account deletion contract gap and deployment-specific security checks remain open in the tracker.
