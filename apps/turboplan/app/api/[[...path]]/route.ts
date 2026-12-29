import { ErrorResponses } from "@/lib/api/utils";

/**
 * JSON 404 for every `/api` path without a route here (the Hono server holds
 * most of the API, on its own host). Otherwise `/api/projects` would match the
 * `/[orgSlug]/[officeSlug]` page and answer 200 with the dashboard shell.
 */
const handleUnknownRoute = () => {
  return ErrorResponses.notFound("Not found");
};

export {
  handleUnknownRoute as DELETE,
  handleUnknownRoute as GET,
  handleUnknownRoute as PATCH,
  handleUnknownRoute as POST,
  handleUnknownRoute as PUT,
};
