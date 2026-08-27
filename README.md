# Open Bay — Cloudflare Workers deployment

## What went wrong before

The build log showed this:

```
Executing user deploy command: npx wrangler deploy
▲ [WARNING] It seems that you have run `wrangler deploy` on a Pages project,
  `wrangler pages deploy` should be used instead.
✘ [ERROR] Missing entry-point to Worker script or to assets directory
```

Two mismatched things. The Cloudflare project was created as a **Worker** with
Git integration, so its deploy command is `wrangler deploy`. But the files were
laid out for **Pages** — a `functions/` directory and `pages_build_output_dir`
in the config. `wrangler deploy` doesn't understand either, so it looked for a
Worker entry point (`main`) or an assets directory, found neither, and stopped.

This package fixes it by matching the layout to the project type. Nothing about
the tool itself changed — only the wrapper around it.

---

## Structure

```
wrangler.toml         main = "src/index.js" and [assets] — the bit that was missing
package.json          pins wrangler for the build environment
src/index.js          Worker entry: routes /api/*, hands the rest to assets
src/chargepoints.js   the Open Charge Map proxy
public/index.html     the tool
public/_headers       security headers
.gitignore            keeps .dev.vars and node_modules out of the repo
```

The Worker handles `/api/chargepoints` itself and passes everything else to
`env.ASSETS.fetch(request)`, which serves `public/`. One deployable unit, and it
gives you somewhere obvious to add the bid portal endpoints later.

---

## Deploy

Push this folder to your repo and the existing build should now succeed —
`npx wrangler deploy` will find `main` and `[assets]` and go.

Check the project's build settings match:

| Setting | Value |
|---|---|
| Build command | *(leave blank)* |
| Deploy command | `npx wrangler deploy` |
| Root directory | `/` |

If you'd rather deploy from your machine:

```bash
npm install
npx wrangler deploy
```

---

## Set the API key

**CLI:**
```bash
npx wrangler secret put OCM_API_KEY
```

**Dashboard:** Workers & Pages → openbay → Settings → Variables and Secrets →
Add → type **Secret** → name `OCM_API_KEY` → paste → Deploy.

Use a secret, not a plaintext variable. Secrets can't be read back once saved.

Get a key at openchargemap.org → my profile → my apps → Register An Application.
**Regenerate the key that was shared in plain text during development** — treat
it as compromised.

---

## Set up the KV cache

Optional. Without it the proxy still works, it just calls Open Charge Map every
time instead of reusing recent lookups.

```bash
npx wrangler kv namespace create OCM_CACHE
```

Paste the returned id into `wrangler.toml` and uncomment the block:

```toml
[[kv_namespaces]]
binding = "OCM_CACHE"
id = "the-id-wrangler-gave-you"
```

Redeploy. The code checks whether the binding exists before using it, so an
unconfigured namespace degrades quietly rather than erroring.

---

## Check it works

```bash
curl -i "https://openbay.YOUR-SUBDOMAIN.workers.dev/api/chargepoints?lat=55.95&lng=-3.19&distance=3"
```

- First call: JSON body, header `X-OpenBay-Cache: MISS`
- Second call: same body, `X-OpenBay-Cache: HIT`

Then through the UI — open the site, enter `EH1`, `M1` or `BS1`, and the scan
panel should fill in within about two seconds.

If it reports the scan unavailable, open the browser console. Failures log under
`[openbay]`, and the message distinguishes a postcode lookup failure from an
Open Charge Map one.

---

## Local development

```bash
npm install
npx wrangler dev
```

Serves the site and runs the Worker at `http://localhost:8787`. Put the key in a
`.dev.vars` file in this folder:

```
OCM_API_KEY=your-key-here
```

Already in `.gitignore` — don't commit it.

---

## Custom domain

Workers & Pages → openbay → Settings → Domains & Routes → Add → Custom domain →
`openbay.co.uk`.

If the domain is on Cloudflare DNS the records and certificate are handled
automatically. If it's registered elsewhere you'll be given nameservers to point
at Cloudflare, which takes a few hours.

Worth doing before showing this to any landowner. A `workers.dev` address
undercuts a product asking people to hand over site details.

---

## Still to configure

`CONFIG` at the top of the script block in `public/index.html`:

| Key | Purpose | Status |
|---|---|---|
| `scanProxy` | Path to the OCM proxy | set to `/api/chargepoints` |
| `ocmKey` | Only used if `scanProxy` is blank | leave empty in production |
| `introEmail` | Fallback inbox for consults and listings | **placeholder** |
| `apiBase` | Bid portal backend. Blank = `mailto:` fallback | **not built yet** |
| `diaryUrl` | Booking link for consults. Blank hides the button | **placeholder** |

Reference IDs use `OB-YEAR-XXXX`. Whatever backend you build should accept those
as the primary key for a consult or a listing.

---

## When you build the bid portal

The routing in `src/index.js` is where new endpoints go:

```js
if (url.pathname === '/api/listings' && request.method === 'POST') {
  return handleListing(request, env, ctx);
}
```

Then set `CONFIG.apiBase` to your own origin — the front end already POSTs to
`/listings` and `/consults` and falls back to `mailto:` when it's blank.

Worth adding on the same platform:

- **D1** for the database — listings, operators, bids, fee records. Bound like KV.
- **Cron Triggers** for closing bid windows on schedule.
- **Queues** for notifying operators when a matching listing publishes.
- **Turnstile** on the publish form before it goes public. Free, and it stops the
  listing table filling with junk once the site is indexed.

---

## If you'd rather have stayed on Pages

Delete the Worker project, create a new one via Workers & Pages → Create →
**Pages** → Connect to Git, and use the earlier package with the `functions/`
directory. Both work. Workers is where Cloudflare is putting its effort, and
having one Worker own both the API and the assets is simpler to reason about
once the bid portal exists — which is why this package goes that way.
