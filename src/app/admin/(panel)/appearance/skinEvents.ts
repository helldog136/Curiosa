"use client";

/** "Update all" lists the major updates "to validate one by one": its button asks the row of that skin to open its validation window. */
export const VALIDATE_MAJOR_EVENT = "curiosa:skin-validate-major";
export const askToValidateMajor = (id: string): void => { window.dispatchEvent(new CustomEvent(VALIDATE_MAJOR_EVENT, { detail: id })); };
