/**
 * @fileoverview The length limits the forms put on text fields. The backend refuses longer values with the same
 * numbers, which live in backend/pkg/service/validate.go; a unit test keeps the two in step.
 */

/**
 * Limits in characters.
 * @type {Readonly<{ shortText: number, longText: number, url: number, domain: number }>}
 */
export const INPUT_LIMITS = Object.freeze({
  /** Names, titles, agencies, contacts, and other one-line text. */
  shortText: 200,
  /** Descriptions, overviews, notes, and question text. */
  longText: 100000,
  /** Job, application, and meeting links. */
  url: 2048,
  /** A company domain. */
  domain: 253,
});
