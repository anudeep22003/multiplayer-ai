import { describe, it } from "vitest";

describe("api client error normalization", () => {
  it.todo("returns an existing ApiError unchanged");
  it.todo("maps an Axios network failure without a response to network");
  it.todo("maps HTTP 400, 401, 403, 404, and 5xx responses to typed codes");
  it.todo("maps unknown non-Axios errors to server with fallback message");
});
