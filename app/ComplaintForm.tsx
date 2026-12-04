import { FocusEvent, FormEvent, useRef, useState } from "react";
import {
  FieldErrors,
  commitFieldError,
  focusFirstError,
  getControlLabel,
  isFormFieldElement,
  matchesUserInvalid,
  setFieldError,
  syncFormValidity,
  validateFullName,
  validateMinimumText,
  validatePhone,
  validateRequired,
} from "./form-validation";
import { siteConfig } from "./site-config";
import {
  ErrorMessage,
  FormErrorAnnouncer,
  PreparedRequest,
} from "./request-form-shared";
import { useFormErrorAnnouncer } from "./use-form-error-announcer";
import { usePreparedRequest } from "./use-prepared-request";

function validateComplaintField(
  name: string,
  value: string,
  requestType?: string,
): string {
  switch (name) {
    case "fullName":
      return validateFullName(value);
    case "phone":
      return validatePhone(value);
    case "subject":
      return validateRequired(value, "موضوع");
    case "description":
      return validateMinimumText(value, "شرح موضوع", 20);
    case "reference":
      return requestType === "پیگیری شکایت" && !value.trim()
        ? "برای پیگیری، کد یا مرجع قبلی را وارد کنید."
        : "";
    default:
      return "";
  }
}

export function ComplaintForm() {
  const [requestType, setRequestType] = useState("ثبت شکایت جدید");
  const [errors, setErrors] = useState<FieldErrors>({});
  const formRef = useRef<HTMLFormElement>(null);
  const dirtyFieldsRef = useRef<Set<string>>(new Set());
  const announcer = useFormErrorAnnouncer();
  const prepared = usePreparedRequest();
  const isFollowUp = requestType === "پیگیری شکایت";

  const handleRequestTypeChange = (nextType: string) => {
    setRequestType(nextType);
    const refControl = formRef.current?.elements.namedItem("reference");
    const refValue = isFormFieldElement(refControl) ? refControl.value : "";
    const refError = validateComplaintField("reference", refValue, nextType);
    if (isFormFieldElement(refControl)) {
      refControl.setCustomValidity(refError);
    }

    if (nextType !== "پیگیری شکایت") {
      commitFieldError(setErrors, "reference", "");
      announcer.clear("reference");
      return;
    }

    if (dirtyFieldsRef.current.has("reference")) {
      commitFieldError(setErrors, "reference", refError);
      if (refError && isFormFieldElement(refControl)) {
        announcer.announce("reference", getControlLabel(refControl), refError);
      } else {
        announcer.clear("reference");
      }
    } else {
      setFieldError(setErrors, "reference", refError);
    }
  };

  const handleFieldChange = (
    element: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
  ) => {
    const { name, value } = element;
    if (!name || name === "requestType") return;
    dirtyFieldsRef.current.add(name);
    const errorMsg = validateComplaintField(name, value, requestType);
    element.setCustomValidity(errorMsg);
    setFieldError(setErrors, name, errorMsg);
    if (!errorMsg) announcer.clear(name);
  };

  const handleFieldBlur = (event: FocusEvent<HTMLFormElement>) => {
    const element = event.target;
    if (!isFormFieldElement(element) || !element.name) return;
    if (element.name === "requestType") return;
    if (
      !dirtyFieldsRef.current.has(element.name) &&
      !matchesUserInvalid(element)
    ) {
      return;
    }
    const errorMsg = validateComplaintField(
      element.name,
      element.value,
      requestType,
    );
    element.setCustomValidity(errorMsg);
    commitFieldError(setErrors, element.name, errorMsg);
    if (errorMsg) {
      announcer.announce(element.name, getControlLabel(element), errorMsg);
    } else {
      announcer.clear(element.name);
    }
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const submittedType = String(form.get("requestType") ?? requestType);
    const fullName = String(form.get("fullName") ?? "");
    const phone = String(form.get("phone") ?? "");
    const reference = String(form.get("reference") ?? "");
    const subject = String(form.get("subject") ?? "");
    const description = String(form.get("description") ?? "");

    const nextErrors: FieldErrors = {
      fullName: validateComplaintField("fullName", fullName),
      phone: validateComplaintField("phone", phone),
      reference: validateComplaintField("reference", reference, submittedType),
      subject: validateComplaintField("subject", subject),
      description: validateComplaintField("description", description),
    };

    syncFormValidity(event.currentTarget, nextErrors);
    announcer.clear();
    setErrors(nextErrors);
    if (focusFirstError(event.currentTarget, nextErrors)) return;

    prepared.prepare(
      [
        submittedType,
        `نام: ${fullName.trim()}`,
        `شماره تماس: ${phone.trim()}`,
        `کد یا مرجع قبلی: ${reference.trim() || "ندارد"}`,
        `موضوع: ${subject.trim()}`,
        `شرح: ${description.trim()}`,
      ].join("\n"),
    );
  };

  return (
    <form
      ref={formRef}
      className="request-form"
      id="complaint-form"
      noValidate
      onSubmit={submit}
      onChange={(event) => {
        if (isFormFieldElement(event.target)) {
          prepared.clear();
          handleFieldChange(event.target);
        }
      }}
      onBlur={handleFieldBlur}
    >
      <div className="form-heading">
        <span>ثبت و پیگیری</span>
        <h2>آماده‌سازی متن شکایت یا درخواست پیگیری</h2>
        <p>
          تا پیش از اعلام ایمیل رسمی یا سامانه ثبت، این فرم فقط متن شما را
          آماده می‌کند. ثبت نهایی از طریق تماس با مدیریت انجام می‌شود.
        </p>
      </div>
      <div className="form-grid">
        <label>
          نوع درخواست
          <select
            name="requestType"
            value={requestType}
            onChange={(event) =>
              handleRequestTypeChange(event.currentTarget.value)
            }
          >
            <option>ثبت شکایت جدید</option>
            <option>پیگیری شکایت</option>
          </select>
        </label>
        <label>
          نام و نام خانوادگی
          <input
            name="fullName"
            type="text"
            required
            minLength={3}
            autoComplete="name"
            enterKeyHint="next"
            aria-invalid={Boolean(errors.fullName)}
            aria-describedby={
              errors.fullName ? "complaint-name-error" : undefined
            }
          />
          <ErrorMessage id="complaint-name-error" message={errors.fullName} />
        </label>
        <label>
          شماره تماس
          <input
            name="phone"
            type="tel"
            dir="ltr"
            inputMode="tel"
            required
            autoComplete="tel"
            enterKeyHint="next"
            aria-invalid={Boolean(errors.phone)}
            aria-describedby={
              errors.phone ? "complaint-phone-error" : undefined
            }
          />
          <ErrorMessage id="complaint-phone-error" message={errors.phone} />
        </label>
        <label>
          کد یا مرجع قبلی
          <input
            name="reference"
            type="text"
            dir="ltr"
            required={isFollowUp}
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            enterKeyHint="next"
            aria-invalid={Boolean(errors.reference)}
            aria-describedby={
              errors.reference ? "complaint-reference-error" : undefined
            }
          />
          <ErrorMessage
            id="complaint-reference-error"
            message={errors.reference}
          />
        </label>
        <label className="form-wide">
          موضوع
          <input
            name="subject"
            type="text"
            required
            enterKeyHint="next"
            aria-invalid={Boolean(errors.subject)}
            aria-describedby={
              errors.subject ? "complaint-subject-error" : undefined
            }
          />
          <ErrorMessage id="complaint-subject-error" message={errors.subject} />
        </label>
        <label className="form-wide">
          شرح موضوع
          <textarea
            name="description"
            rows={6}
            required
            minLength={20}
            maxLength={2000}
            aria-invalid={Boolean(errors.description)}
            aria-describedby={
              errors.description ? "complaint-description-error" : undefined
            }
          />
          <ErrorMessage
            id="complaint-description-error"
            message={errors.description}
          />
        </label>
      </div>
      <button className="form-submit" type="submit">
        بررسی و آماده‌سازی متن
      </button>
      <FormErrorAnnouncer message={announcer.message} />
      <PreparedRequest
        title="پیش‌نویس شکایت یا پیگیری"
        preparedText={prepared.preparedText}
        copyMessage={prepared.copyMessage}
        resultRef={prepared.resultRef}
        onCopy={prepared.copy}
        contactLabel="تماس با مدیریت"
        contactHref={siteConfig.contact.management[0].href}
      />
    </form>
  );
}
