import type { Dispatch, SetStateAction } from "react";
import { formatPersianNumber, toAsciiDigits } from "./persian-numbers.mjs";

export type FieldErrors = Record<string, string>;

export type FormFieldElement =
  | HTMLInputElement
  | HTMLSelectElement
  | HTMLTextAreaElement;

export function isFormFieldElement(target: unknown): target is FormFieldElement {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLSelectElement ||
    target instanceof HTMLTextAreaElement
  );
}

/**
 * Safely check `:user-invalid` without throwing in DOM implementations
 * (such as jsdom) whose selector engine does not yet parse the pseudo-class.
 */
export function matchesUserInvalid(element: Element): boolean {
  try {
    return element.matches(":user-invalid");
  } catch {
    return false;
  }
}

/**
 * Synchronize native constraint validation (`setCustomValidity`) with custom
 * validation errors across all named controls in a form so `:user-invalid`
 * matches `aria-invalid`.
 */
export function syncFormValidity(
  form: HTMLFormElement,
  errors: FieldErrors,
  fieldFilter?: (name: string) => boolean,
): void {
  for (const control of Array.from(form.elements)) {
    if (!isFormFieldElement(control) || !control.name) continue;
    if (fieldFilter && !fieldFilter(control.name)) continue;
    control.setCustomValidity(errors[control.name] ?? "");
  }
}

/**
 * Derive a clean spoken field label for live-region announcements, excluding
 * control option text, inline error spans, and decorative aria-hidden nodes.
 */
export function getControlLabel(element: FormFieldElement): string {
  const ariaLabel = element.getAttribute("aria-label")?.trim();
  if (ariaLabel) return ariaLabel;

  const label = element.labels?.[0];
  if (!label) return "";

  const copy = label.cloneNode(true) as HTMLElement;
  copy
    .querySelectorAll("input, select, textarea, .field-error, [aria-hidden='true']")
    .forEach((node) => node.remove());
  return (copy.textContent ?? "").replace(/\s+/g, " ").trim();
}

/**
 * Re-validate one field, but only once it already carries an entry: a field the
 * visitor has not submitted yet must not sprout an error while they type in it.
 */
export function setFieldError(
  setErrors: Dispatch<SetStateAction<FieldErrors>>,
  field: string,
  message: string,
) {
  setErrors((current) =>
    field in current ? { ...current, [field]: message } : current,
  );
}

/**
 * Set or clear a single field's error entry (e.g., on blur or discrete change).
 */
export function commitFieldError(
  setErrors: Dispatch<SetStateAction<FieldErrors>>,
  field: string,
  message: string,
) {
  setErrors((current) => {
    if (!message && !(field in current)) return current;
    if (current[field] === message) return current;
    return { ...current, [field]: message };
  });
}

/**
 * Move focus to the first field that failed, so the visitor lands on the
 * problem instead of hunting for it. Returns true when the form has errors.
 */
export function focusFirstError(
  form: HTMLFormElement,
  errors: FieldErrors,
): boolean {
  const firstErrorField = Object.entries(errors).find(([, message]) =>
    Boolean(message),
  )?.[0];
  if (!firstErrorField) return false;

  const firstInvalid = form.elements.namedItem(firstErrorField);
  if (firstInvalid instanceof HTMLElement) firstInvalid.focus();
  return true;
}

// Iranian mobile (09xxxxxxxxx) or 2-digit provincial area code + 8-digit landline (0[1-8]x xxxxxxxx).
const iranianPhonePattern = /^(?:\+98|0098|98|0)?(?:9\d{9}|[1-8]\d{9})$/;

export function normalizePhone(value: string) {
  return toAsciiDigits(value).replace(
    /[\s()–—\u200e\u200f\u202a-\u202e\u2066-\u2069-]/g,
    "",
  );
}

export function validateFullName(value: string) {
  const normalized = value.trim();
  if (!normalized) return "نام و نام خانوادگی را وارد کنید.";
  if (normalized.length < 3) return "نام واردشده باید حداقل ۳ حرف باشد.";
  return "";
}

export function validatePhone(value: string) {
  const normalized = normalizePhone(value);
  if (!normalized) return "شماره تماس را وارد کنید.";
  if (!iranianPhonePattern.test(normalized)) {
    return "شماره تماس معتبر ایرانی وارد کنید؛ مانند ۰۹۱۲۱۲۳۴۵۶۷.";
  }
  return "";
}
export function validateRequired(value: string, label: string) {
  return value.trim() ? "" : `${label} را وارد کنید.`;
}

export function validateMinimumText(
  value: string,
  label: string,
  minimum: number,
) {
  const requiredError = validateRequired(value, label);
  if (requiredError) return requiredError;
  if (value.trim().length < minimum) {
    return `${label} باید حداقل ${formatPersianNumber(minimum)} حرف باشد.`;
  }
  return "";
}
