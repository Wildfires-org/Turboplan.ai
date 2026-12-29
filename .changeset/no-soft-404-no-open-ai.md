---
"turboplan": patch
"turboplan-server": patch
---

A deployment without a landing page (`LANDING_URL` unset on the API) no longer
runs AI for signed-out callers: `/generate-titles`,
`/api/public/validate-prompt` and `/api/public/enhance-prompt` answer 401 there.
If you run the landing page, make sure the API has `LANDING_URL` set. The web
app answers 404 instead of 200 with an empty dashboard for `/api` paths it does
not serve and for files that do not exist (`/docker-compose.yml`), and opening a
sign-in endpoint as a link goes to the login page instead of a 500.
