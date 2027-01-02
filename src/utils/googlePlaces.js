export const GOOGLE_PLACES_PAGE_TOKEN_MAX_LENGTH = 2048;

export function isValidGooglePageToken(token) {
  return typeof token === 'string'
    && token.length <= GOOGLE_PLACES_PAGE_TOKEN_MAX_LENGTH
    && !/[\r\n]/.test(token);
}
