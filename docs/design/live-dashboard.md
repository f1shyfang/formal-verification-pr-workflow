# Live local dashboard

Run `npm run dashboard:live` with the local engine already running. This starts the dashboard on `http://127.0.0.1:4387/`, backed by authenticated engine requests rather than fixture files. `DASHBOARD_PORT` can override the port.

The launcher reads existing local runtime credentials from ignored `.env.runtime` and repository/engine settings from `.env.local`. It does not provision model credentials, reconcile PRs, or publish comments. Engine credentials remain server-side.

HTTP Basic sign-in uses username `viewer` and the existing `LOCAL_DASHBOARD_TOKEN` from `.env.runtime` (or its environment override). Use a browser that supports HTTP Basic authentication; the in-app browser reported `ERR_INVALID_AUTH_CREDENTIALS` rather than displaying a sign-in prompt.

Verified against the live engine: authenticated page/list/detail responses, repository-scoped current and historical PR evidence, GitHub current-head presence, anonymous access rejection, and absence of the engine credential from page HTML.
