/**
 * Pure username validation and OAuth metadata candidate derivation.
 * React- and provider-free so rules stay deterministic and unit-testable.
 */

export type UsernameValidationResult =
  | { readonly ok: true; readonly username: string }
  | { readonly ok: false; readonly error: string };

export interface ProviderUserMetadata {
  readonly givenName?: unknown;
  readonly fullName?: unknown;
  readonly name?: unknown;
  readonly email?: unknown;
}

const WHITESPACE_PATTERN = /\s/;
const SPLIT_WHITESPACE_PATTERN = /\s+/;

/**
 * Normalizes (`trim` + `toLowerCase`) and enforces a single non-empty word
 * with no internal whitespace, matching backend `PUT /me` validation.
 */
export function validateUsername(raw: string): UsernameValidationResult {
  const normalized = raw.trim().toLowerCase();

  if (normalized.length === 0) {
    return { ok: false, error: "Please enter a username." };
  }

  if (WHITESPACE_PATTERN.test(normalized)) {
    return { ok: false, error: "Username cannot contain spaces." };
  }

  return { ok: true, username: normalized };
}

function firstTokenFromUnknown(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return "";
  }

  const [firstToken = ""] = trimmed.split(SPLIT_WHITESPACE_PATTERN);
  return firstToken;
}

function emailLocalPart(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }

  const trimmed = value.trim();
  const atIndex = trimmed.indexOf("@");
  if (atIndex <= 0) {
    return "";
  }

  return trimmed.slice(0, atIndex);
}

/**
 * Derives a pre-filled single-word username candidate from OAuth metadata:
 * `givenName` -> first whitespace token of `fullName` / `name` -> local part of `email`.
 * Returns `""` if no valid candidate exists so onboarding prompts manual entry.
 */
export function deriveSuggestedUsername(
  metadata: ProviderUserMetadata,
): string {
  const candidates = [
    firstTokenFromUnknown(metadata.givenName),
    firstTokenFromUnknown(metadata.fullName),
    firstTokenFromUnknown(metadata.name),
    emailLocalPart(metadata.email),
  ];

  for (const candidate of candidates) {
    const validated = validateUsername(candidate);
    if (validated.ok) {
      return validated.username;
    }
  }

  return "";
}
