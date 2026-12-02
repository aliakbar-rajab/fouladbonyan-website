import { FormEvent, KeyboardEvent, useId, useMemo, useState } from "react";
import { calculateRebarWeight } from "./catalog-behavior.mjs";
import {
  FieldErrors,
  commitFieldError,
  focusFirstError,
  getControlLabel,
  setFieldError,
  syncFormValidity,
} from "./form-validation";
import { formatPersianNumber, parsePersianNumber } from "./persian-numbers.mjs";
import { ScaleIcon } from "./icons";
import { ErrorMessage, FormErrorAnnouncer } from "./request-form-shared";
import { useFormErrorAnnouncer } from "./use-form-error-announcer";

type CalculatorField = "diameter" | "length" | "quantity";

/*
 * Diameter and length get the same invalid treatment as quantity: a weight
 * computed from silent garbage (0.5 mm, 0 m) is worse than an error. The
 * diameter floor is 1 mm -- no real rebar is under 1 mm. Empty stays valid
 * while the field is being cleared mid-edit. An invalid field suppresses the
 * weight immediately, while inline error messages wait for blur or submit so
 * intermediate keystrokes (like "0" on the way to "0.5") do not yell at the
 * visitor.
 */
function validateCalculatorField(field: CalculatorField, value: string): string {
  if (value.trim() === "") return "";
  const parsed = parsePersianNumber(value);
  if (field === "diameter") {
    return parsed === null || parsed < 1
      ? "قطر باید حداقل ۱ میلی‌متر باشد."
      : "";
  }
  if (field === "length") {
    return parsed === null || parsed <= 0
      ? "طول هر شاخه باید عددی بزرگ‌تر از صفر باشد."
      : "";
  }
  return parsed === null || !Number.isInteger(parsed) || parsed <= 0
    ? "تعداد شاخه باید یک عدد صحیح مثبت باشد."
    : "";
}

/**
 * Interactive rebar weight calculator used both as a collapsible sidebar tool
 * on /rebar/* and expanded inline on /guide/rebar-weight-chart/.
 */
export function RebarWeightCalculator({
  defaultOpen = false,
  averagePricePerKg = null,
  showGuideLink = true,
}: {
  defaultOpen?: boolean;
  averagePricePerKg?: number | null;
  showGuideLink?: boolean;
} = {}) {
  const [open, setOpen] = useState(defaultOpen);
  const [diameter, setDiameter] = useState("16");
  const [length, setLength] = useState("12");
  const [quantity, setQuantity] = useState("1");
  const [errors, setErrors] = useState<FieldErrors>({});
  const announcer = useFormErrorAnnouncer();

  const idPrefix = useId();
  const diameterId = `${idPrefix}-diameter`;
  const lengthId = `${idPrefix}-length`;
  const quantityId = `${idPrefix}-quantity`;
  const diameterErrorId = `${idPrefix}-diameter-error`;
  const lengthErrorId = `${idPrefix}-length-error`;
  const quantityErrorId = `${idPrefix}-quantity-error`;
  const outputFor = `${diameterId} ${lengthId} ${quantityId}`;

  const rawDiameterError = validateCalculatorField("diameter", diameter);
  const rawLengthError = validateCalculatorField("length", length);
  const rawQuantityError = validateCalculatorField("quantity", quantity);

  const weight = useMemo(
    () =>
      rawDiameterError || rawLengthError || rawQuantityError
        ? null
        : calculateRebarWeight(diameter, length, quantity),
    [
      diameter,
      length,
      quantity,
      rawDiameterError,
      rawLengthError,
      rawQuantityError,
    ],
  );

  const handleFieldChange = (
    field: CalculatorField,
    input: HTMLInputElement,
    setValue: (next: string) => void,
  ) => {
    const nextValue = input.value;
    setValue(nextValue);
    const errorMsg = validateCalculatorField(field, nextValue);
    input.setCustomValidity(errorMsg);
    setFieldError(setErrors, field, errorMsg);
    if (!errorMsg) announcer.clear(field);
  };

  const handleFieldBlur = (field: CalculatorField, input: HTMLInputElement) => {
    const errorMsg = validateCalculatorField(field, input.value);
    input.setCustomValidity(errorMsg);
    commitFieldError(setErrors, field, errorMsg);
    if (errorMsg) {
      announcer.announce(field, getControlLabel(input), errorMsg);
    } else {
      announcer.clear(field);
    }
  };

  const validateAll = (form: HTMLFormElement) => {
    const nextErrors: FieldErrors = {
      diameter: validateCalculatorField("diameter", diameter),
      length: validateCalculatorField("length", length),
      quantity: validateCalculatorField("quantity", quantity),
    };
    syncFormValidity(form, nextErrors);
    announcer.clear();
    setErrors(nextErrors);
    focusFirstError(form, nextErrors);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    validateAll(event.currentTarget);
  };

  const handleEnterKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (event.currentTarget.form) {
      validateAll(event.currentTarget.form);
    }
  };

  return (
    <section className="calculator-card">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? "rebar-weight-calculator" : undefined}
        onClick={() => setOpen((current) => !current)}
      >
        <span>
          <ScaleIcon />
        </span>
        <span>
          <strong>محاسبه وزن میلگرد</strong>
          <small>بر اساس فرمول وزن استاندارد</small>
        </span>
        <b aria-hidden="true">{open ? "−" : "+"}</b>
      </button>
      {open ? (
        <form
          id="rebar-weight-calculator"
          className="calculator-fields"
          noValidate
          onSubmit={handleSubmit}
        >
          <label htmlFor={diameterId}>
            قطر (میلی‌متر)
            <input
              id={diameterId}
              name="diameter"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              enterKeyHint="next"
              value={diameter}
              aria-invalid={Boolean(errors.diameter)}
              aria-describedby={errors.diameter ? diameterErrorId : undefined}
              onChange={(event) =>
                handleFieldChange("diameter", event.currentTarget, setDiameter)
              }
              onBlur={(event) =>
                handleFieldBlur("diameter", event.currentTarget)
              }
              onKeyDown={handleEnterKey}
            />
          </label>
          <ErrorMessage id={diameterErrorId} message={errors.diameter} />
          <label htmlFor={lengthId}>
            طول هر شاخه (متر)
            <input
              id={lengthId}
              name="length"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              enterKeyHint="next"
              value={length}
              aria-invalid={Boolean(errors.length)}
              aria-describedby={errors.length ? lengthErrorId : undefined}
              onChange={(event) =>
                handleFieldChange("length", event.currentTarget, setLength)
              }
              onBlur={(event) => handleFieldBlur("length", event.currentTarget)}
              onKeyDown={handleEnterKey}
            />
          </label>
          <ErrorMessage id={lengthErrorId} message={errors.length} />
          <label htmlFor={quantityId}>
            تعداد شاخه
            <input
              id={quantityId}
              name="quantity"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              enterKeyHint="done"
              value={quantity}
              aria-invalid={Boolean(errors.quantity)}
              aria-describedby={errors.quantity ? quantityErrorId : undefined}
              onChange={(event) =>
                handleFieldChange("quantity", event.currentTarget, setQuantity)
              }
              onBlur={(event) =>
                handleFieldBlur("quantity", event.currentTarget)
              }
              onKeyDown={handleEnterKey}
            />
          </label>
          <ErrorMessage id={quantityErrorId} message={errors.quantity} />
          <p>
            وزن تقریبی:
            <output htmlFor={outputFor} aria-live="polite">
              <strong>
                {weight === null ? " — " : ` ${formatPersianNumber(weight, 2)} `}
                کیلوگرم
              </strong>
            </output>
          </p>
          {averagePricePerKg && averagePricePerKg > 0 ? (
            <p className="calculator-cost-estimate">
              برآورد قیمت (بر پایه میانگین میلگرد آجدار):
              <output htmlFor={outputFor} aria-live="polite">
                <strong>
                  {weight === null
                    ? " — "
                    : ` ${formatPersianNumber(Math.round(weight * averagePricePerKg))} `}
                  تومان
                </strong>
              </output>
              <a href="/rebar/ribbed/">مشاهده قیمت روز میلگرد آجدار</a>
            </p>
          ) : null}
          {showGuideLink ? (
            <a href="/guide/rebar-weight-chart/" className="calculator-guide-link">
              مشاهده جدول کامل وزن میلگرد و فرمول محاسباتی ←
            </a>
          ) : null}
          <FormErrorAnnouncer message={announcer.message} />
        </form>
      ) : null}
    </section>
  );
}
