import { FocusEvent, FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { createRetryableLoader, loadAllGroupCatalogs } from "./catalog-reader";
import { CloseIcon, PhoneIcon } from "./icons";
import { siteConfig } from "./site-config";
import { formatPersianNumber } from "./persian-numbers.mjs";
import {
  FieldErrors,
  commitFieldError,
  focusFirstError,
  getControlLabel,
  isFormFieldElement,
  matchesUserInvalid,
  setFieldError,
  syncFormValidity,
} from "./form-validation";
import { onPrerenderActivate, takeQuoteHandoff } from "./page-load-handoff";
import {
  createQuoteRequest,
  formatQuoteDate,
  isQuoteProduct,
  isQuoteUnit,
  quoteDisclaimer,
  quoteProductNames,
  type GeneratedQuote,
  type QuoteRequest,
  type RawQuoteItem,
} from "./quote-request";
import { QuoteDocument } from "./QuoteDocument";
import { ErrorMessage, FormErrorAnnouncer } from "./request-form-shared";
import { useCatalogData } from "./use-catalog-data";
import { useFormErrorAnnouncer } from "./use-form-error-announcer";
import { usePreparedRequest } from "./use-prepared-request";

const MAX_QUOTE_ITEMS = 100;

const loadQuoteRequest = createRetryableLoader<QuoteRequest>(async () =>
  createQuoteRequest(await loadAllGroupCatalogs()),
);

const emptyQuoteRequest = createQuoteRequest();

const createQuoteItem = (id: number): RawQuoteItem => ({
  id,
  product: "",
  quantity: "",
  unit: "تن",
  dimensions: "",
  rebarDiameterMm: "",
  pieceOptionKey: "",
});

function Amount({ value }: { value: number }) {
  return (
    <>
      {formatPersianNumber(value)}
      <small> تومان</small>
    </>
  );
}

const salesPhone = siteConfig.contact.phones[0];

export function QuoteRequestForm() {
  const [errors, setErrors] = useState<FieldErrors>({});
  const [items, setItems] = useState<RawQuoteItem[]>([createQuoteItem(1)]);
  const [generatedQuote, setGeneratedQuote] = useState<GeneratedQuote | null>(
    null,
  );
  const nextItemId = useRef(2);
  const formRef = useRef<HTMLFormElement>(null);
  const dirtyFieldsRef = useRef<Set<string>>(new Set());
  const announcer = useFormErrorAnnouncer();
  const prepared = usePreparedRequest();
  const catalogState = useCatalogData(loadQuoteRequest, "quote");
  const pricingStatus = catalogState.status;
  const quoteRequest =
    catalogState.status === "ready" ? catalogState.data : emptyQuoteRequest;

  useEffect(() => {
    let frame = 0;
    const applyPrefill = () => {
      const prefill = takeQuoteHandoff();
      if (!prefill) return;

      frame = window.requestAnimationFrame(() => {
        setItems((current) => {
          const first = current[0];
          if (!first || first.product || first.dimensions) return current;
          return [
            emptyQuoteRequest.patchItem(first, prefill),
            ...current.slice(1),
          ];
        });
      });
    };

    applyPrefill();
    const cancelActivation = onPrerenderActivate(applyPrefill);
    return () => {
      cancelActivation();
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  /*
   * Contact fields only. Every item field is already re-validated by
   * `updateItem`, which is the only place that knows the two things an item
   * message needs: the row's position (messages name it, "کالای ۲") and its
   * unit (a شاخه quantity must be a whole number, a تن quantity need not be).
   *
   * This handler runs on the form, so it fires *after* the item's own onChange
   * for the same event. Validating item fields here too meant re-deriving them
   * from nothing and always getting index 0 and تن: the correct message
   * `updateItem` had just written was overwritten a moment later by one that
   * named the wrong row, and a fractional شاخه quantity had its error cleared
   * -- aria-invalid and all -- while submit went on rejecting it.
   */
  const validateChangedField = (
    element: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
  ) => {
    const { name, value } = element;
    if (!name || name.startsWith("item") || name === "notes") return;
    dirtyFieldsRef.current.add(name);
    const isCheckbox =
      element instanceof HTMLInputElement && element.type === "checkbox";
    const fieldValue = isCheckbox ? element.checked : value;
    const errorMsg = quoteRequest.validateField(name, fieldValue);
    element.setCustomValidity(errorMsg);
    if (isCheckbox) {
      commitFieldError(setErrors, name, errorMsg);
      if (errorMsg) {
        announcer.announce(name, getControlLabel(element), errorMsg);
      } else {
        announcer.clear(name);
      }
      return;
    }
    setFieldError(setErrors, name, errorMsg);
    if (!errorMsg) announcer.clear(name);
  };

  const handleFormBlur = (event: FocusEvent<HTMLFormElement>) => {
    const element = event.target;
    if (!isFormFieldElement(element) || !element.name) return;
    const { name } = element;
    if (
      name === "notes" ||
      name.startsWith("itemDimensions-") ||
      name.startsWith("itemRebarDiameter-") ||
      name.startsWith("itemPieceOption-") ||
      name.startsWith("itemUnit-")
    ) {
      return;
    }
    if (!dirtyFieldsRef.current.has(name) && !matchesUserInvalid(element)) {
      return;
    }

    let errorMsg: string;
    if (name.startsWith("itemProduct-")) {
      const itemId = Number(name.slice("itemProduct-".length));
      const itemIndex = items.findIndex((item) => item.id === itemId);
      if (itemIndex === -1) return;
      errorMsg = quoteRequest.validateField("product", items[itemIndex].product, {
        itemIndex,
      });
    } else if (name.startsWith("itemQuantity-")) {
      const itemId = Number(name.slice("itemQuantity-".length));
      const itemIndex = items.findIndex((item) => item.id === itemId);
      if (itemIndex === -1) return;
      const item = items[itemIndex];
      errorMsg = quoteRequest.validateField("quantity", item.quantity, {
        product: item.product,
        unit: item.unit,
        itemIndex,
      });
    } else {
      const isCheckbox =
        element instanceof HTMLInputElement && element.type === "checkbox";
      errorMsg = quoteRequest.validateField(
        name,
        isCheckbox ? element.checked : element.value,
      );
    }

    element.setCustomValidity(errorMsg);
    commitFieldError(setErrors, name, errorMsg);
    if (errorMsg) {
      announcer.announce(name, getControlLabel(element), errorMsg);
    } else {
      announcer.clear(name);
    }
  };

  const { items: pricedItems, totals } = useMemo(
    () => quoteRequest.estimateItems(items, pricingStatus),
    [items, quoteRequest, pricingStatus],
  );

  const clearDraft = () => {
    prepared.clear();
    setGeneratedQuote(null);
  };

  const updateItem = (itemId: number, patch: Partial<RawQuoteItem>) => {
    const index = items.findIndex((item) => item.id === itemId);
    if (index === -1) return;

    const patched = quoteRequest.patchItem(items[index], patch);

    setItems(items.map((item, position) => (position === index ? patched : item)));

    const productField = `itemProduct-${itemId}`;
    const quantityField = `itemQuantity-${itemId}`;

    if ("product" in patch) {
      dirtyFieldsRef.current.add(productField);
      const productError = quoteRequest.validateField("product", patched.product, {
        itemIndex: index,
      });
      const productControl = formRef.current?.elements.namedItem(productField);
      if (isFormFieldElement(productControl)) {
        productControl.setCustomValidity(productError);
      }
      setFieldError(setErrors, productField, productError);
      if (!productError) announcer.clear(productField);
    }
    // A product change can move the unit, so the quantity rule it is checked
    // against moves with it.
    if ("product" in patch || "quantity" in patch || "unit" in patch) {
      if ("quantity" in patch) {
        dirtyFieldsRef.current.add(quantityField);
      }
      const quantityError = quoteRequest.validateField("quantity", patched.quantity, {
        product: patched.product,
        unit: patched.unit,
        itemIndex: index,
      });
      const quantityControl = formRef.current?.elements.namedItem(quantityField);
      if (isFormFieldElement(quantityControl)) {
        quantityControl.setCustomValidity(quantityError);
      }
      if (
        !("quantity" in patch) &&
        dirtyFieldsRef.current.has(quantityField) &&
        patched.quantity.trim() !== ""
      ) {
        commitFieldError(setErrors, quantityField, quantityError);
        if (quantityError && isFormFieldElement(quantityControl)) {
          announcer.announce(
            quantityField,
            getControlLabel(quantityControl),
            quantityError,
          );
        } else if (!quantityError) {
          announcer.clear(quantityField);
        }
      } else {
        setFieldError(setErrors, quantityField, quantityError);
        if (!quantityError) announcer.clear(quantityField);
      }
    }
    clearDraft();
  };

  /*
   * Item error messages name the item by its position ("کالای ۲"), so adding or
   * removing a row makes the messages under it stale and they are dropped.
   * Contact errors are not renumbered by that, so they stay: clearing every
   * error made the visitor's outstanding name or phone problem disappear from
   * the page the moment they added a second product.
   */
  const dropItemErrors = () => {
    for (const field of Array.from(dirtyFieldsRef.current)) {
      if (field.startsWith("item")) {
        dirtyFieldsRef.current.delete(field);
        announcer.clear(field);
      }
    }
    if (formRef.current) {
      syncFormValidity(formRef.current, {}, (name) => name.startsWith("item"));
    }
    setErrors((current) =>
      Object.fromEntries(
        Object.entries(current).filter(([field]) => !field.startsWith("item")),
      ),
    );
  };

  const addItem = () => {
    if (items.length >= MAX_QUOTE_ITEMS) return;
    const added = createQuoteItem(nextItemId.current++);
    setItems((current) => [...current, added]);
    dropItemErrors();
    clearDraft();
    window.requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>(`[name="itemProduct-${added.id}"]`)
        ?.focus();
    });
  };

  const removeItem = (itemId: number) => {
    if (items.length === 1) return;
    setItems((current) => current.filter((item) => item.id !== itemId));
    dropItemErrors();
    clearDraft();
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const contact = {
      fullName: String(form.get("fullName") ?? ""),
      phone: String(form.get("phone") ?? ""),
      destination: String(form.get("destination") ?? ""),
      notes: String(form.get("notes") ?? ""),
    };

    const evaluation = quoteRequest.evaluateRequest({
      contact,
      items,
      acceptDisclaimer: form.get("acceptDisclaimer") === "on",
    });

    syncFormValidity(event.currentTarget, evaluation.validation.errors);
    announcer.clear();
    setErrors(evaluation.validation.errors);
    if (focusFirstError(event.currentTarget, evaluation.validation.errors)) {
      return;
    }

    prepared.prepare(evaluation.message);
    setGeneratedQuote(evaluation.document);
  };

  /*
   * Phones get a bar pinned to the bottom with the running total, so the
   * number stays in sight while the item list scrolls. It steps aside while
   * the summary it repeats is on screen, and once the document exists.
   */
  const summaryRef = useRef<HTMLElement>(null);
  const [summaryInView, setSummaryInView] = useState(false);
  useEffect(() => {
    const summary = summaryRef.current;
    if (!summary || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      ([entry]) => setSummaryInView(entry.isIntersecting),
      { threshold: 0.1 },
    );
    observer.observe(summary);
    return () => observer.disconnect();
  }, []);
  const dockHidden = summaryInView || generatedQuote !== null;

  const totalStatus =
    pricingStatus === "loading"
      ? "در حال دریافت قیمت‌های سایت…"
      : pricingStatus === "error"
        ? "دریافت قیمت تقریبی ممکن نشد؛ برای قیمت روز با واحد فروش تماس بگیرید."
        : totals.hasAnyPriced
          ? `${formatPersianNumber(totals.pricedItemCount)} از ${formatPersianNumber(items.length)} کالا محاسبه شد · تقریبی و غیرقطعی`
          : "با انتخاب کالا و واردکردن مقدار، برآورد اینجا نمایش داده می‌شود.";

  return (
    <form
      ref={formRef}
      className="quote-sheet"
      id="quote-form"
      noValidate
      onSubmit={submit}
      onChange={(event) => {
        clearDraft();
        if (isFormFieldElement(event.target)) {
          validateChangedField(event.target);
        }
      }}
      onBlur={handleFormBlur}
    >
      {/*
        Its own box so the sticky summary is bounded by the item list: in the
        form itself it would ride down over the generated document.
      */}
      <div className="quote-workspace">
        <section className="quote-panel" aria-labelledby="quote-items-heading">
          <header className="quote-panel-head">
            <h2 id="quote-items-heading">
              <span className="quote-panel-index" aria-hidden="true">
                ۱
              </span>
              کالاها
            </h2>
            <span className="quote-panel-count">
              {formatPersianNumber(items.length)} قلم
            </span>
          </header>

          <div className="quote-lines">
            <div className="quote-lines-head" aria-hidden="true">
              <span>#</span>
              <span>نوع محصول</span>
              <span>ابعاد، گرید یا استاندارد</span>
              <span>مقدار</span>
              <span>برآورد</span>
            </div>
            {pricedItems.map((priced, index) => {
              const { product, unit, id, pieceOptionKey, rebarDiameterMm, dimensions } = priced;
              const number = formatPersianNumber(index + 1);
              const productField = `itemProduct-${id}`;
              const quantityField = `itemQuantity-${id}`;
              const productErrorId = `quote-product-${id}-error`;
              const quantityErrorId = `quote-quantity-${id}-error`;
              const priceHintId = `quote-price-${id}-hint`;
              const noteId = `quote-price-${id}-note`;

              const pieceOptions = priced.pieceOptions;
              const requiresRebar = priced.requiresRebarDiameter;
              const isPiece = priced.isPieceUnit;
              const { estimate } = priced;
              const hint = estimate.kind === "none" ? estimate.hint : undefined;
              const describedBy = [
                errors[quantityField] ? quantityErrorId : "",
                priceHintId,
                hint ? noteId : "",
              ]
                .filter(Boolean)
                .join(" ");
              const showRebar = requiresRebar && isPiece;
              const showPieceOptions = pieceOptions.length > 0 && isPiece;

              return (
                <fieldset className="quote-line" key={id}>
                  <legend className="sr-only">کالای {number}</legend>
                  <span className="quote-line-number" aria-hidden="true">
                    <span className="quote-line-word">کالای </span>
                    {number}
                  </span>
                  <label className="quote-field quote-line-product">
                    <span className="quote-field-label">نوع محصول</span>
                    <select
                      name={productField}
                      required
                      value={product}
                      onChange={(event) => {
                        const val = event.currentTarget.value;
                        if (isQuoteProduct(val)) {
                          updateItem(id, { product: val });
                        }
                      }}
                      aria-invalid={Boolean(errors[productField])}
                      aria-describedby={
                        errors[productField] ? productErrorId : undefined
                      }
                    >
                      <option value="" disabled>
                        انتخاب کنید
                      </option>
                      {quoteProductNames.map((p) => (
                        <option key={p}>{p}</option>
                      ))}
                    </select>
                    <ErrorMessage
                      id={productErrorId}
                      message={errors[productField]}
                    />
                  </label>
                  <label className="quote-field quote-line-spec">
                    <span className="quote-field-label">ابعاد، گرید یا استاندارد</span>
                    <input
                      name={`itemDimensions-${id}`}
                      type="text"
                      enterKeyHint="next"
                      placeholder="مثلاً A3 سایز ۱۶"
                      value={dimensions}
                      onChange={(event) =>
                        updateItem(id, {
                          dimensions: event.currentTarget.value,
                        })
                      }
                    />
                  </label>
                  <label className="quote-field quote-line-qty">
                    <span className="quote-field-label">مقدار تقریبی</span>
                    <span className="quote-qty-control">
                      <input
                        name={quantityField}
                        type="text"
                        inputMode={isPiece ? "numeric" : "decimal"}
                        required
                        autoComplete="off"
                        enterKeyHint="next"
                        placeholder="۰"
                        value={priced.quantity}
                        onChange={(event) =>
                          updateItem(id, {
                            quantity: event.currentTarget.value,
                          })
                        }
                        aria-invalid={Boolean(errors[quantityField])}
                        aria-describedby={describedBy}
                      />
                      <select
                        name={`itemUnit-${id}`}
                        aria-label={`واحد مقدار کالای ${number}`}
                        value={unit}
                        onChange={(event) => {
                          const val = event.currentTarget.value;
                          if (isQuoteUnit(val)) {
                            updateItem(id, { unit: val });
                          }
                        }}
                      >
                        {priced.availableUnits.map((u) => (
                          <option key={u} value={u}>{u === unit ? priced.effectiveUnit : u}</option>
                        ))}
                      </select>
                    </span>
                    <ErrorMessage
                      id={quantityErrorId}
                      message={errors[quantityField]}
                    />
                  </label>
                  <div
                    className={`quote-line-price quote-line-price--${estimate.kind}`}
                    id={priceHintId}
                  >
                    <span className="quote-field-label">برآورد</span>
                    {estimate.kind === "priced" ? (
                      <>
                        <strong>
                          <Amount value={estimate.total} />
                        </strong>
                        {estimate.rate ? <span>{estimate.rate}</span> : null}
                        {priced.priceFetchedAt ? (
                          <span>
                            تاریخ دریافت قیمت{" "}
                            <time dateTime={priced.priceFetchedAt}>
                              {formatQuoteDate(new Date(priced.priceFetchedAt))}
                            </time>
                          </span>
                        ) : null}
                      </>
                    ) : estimate.kind === "sales" ? (
                      <strong>استعلام فروش</strong>
                    ) : (
                      <strong>
                        <span aria-hidden="true">
                          {estimate.kind === "loading" ? "…" : "—"}
                        </span>
                        <span className="sr-only">هنوز محاسبه نشده</span>
                      </strong>
                    )}
                  </div>
                  {items.length > 1 ? (
                    <button
                      className="quote-line-remove"
                      type="button"
                      onClick={() => removeItem(id)}
                      aria-label={`حذف کالای ${number}`}
                      title="حذف این کالا"
                    >
                      <CloseIcon />
                    </button>
                  ) : null}
                  {showRebar || showPieceOptions ? (
                    <div className="quote-line-extra">
                      {showRebar ? (
                        <label className="quote-field">
                          <span>قطر میلگرد برای محاسبه وزن (میلی‌متر)</span>
                          <input
                            name={`itemRebarDiameter-${id}`}
                            type="text"
                            inputMode="decimal"
                            autoComplete="off"
                            enterKeyHint="next"
                            placeholder="مثلاً ۸"
                            value={rebarDiameterMm}
                            onChange={(event) =>
                              updateItem(id, {
                                rebarDiameterMm: event.currentTarget.value,
                              })
                            }
                          />
                        </label>
                      ) : null}
                      {showPieceOptions ? (
                        <label className="quote-field">
                          <span>انتخاب دقیق از فهرست قیمت سایت</span>
                          <select
                            name={`itemPieceOption-${id}`}
                            value={pieceOptionKey}
                            onChange={(event) =>
                              updateItem(id, {
                                pieceOptionKey: event.currentTarget.value,
                              })
                            }
                          >
                            <option value="">انتخاب کنید</option>
                            {pieceOptions.map((option) => (
                              <option key={option.key} value={option.key}>
                                {option.label}
                              </option>
                            ))}
                          </select>
                        </label>
                      ) : null}
                    </div>
                  ) : null}
                  {hint ? (
                    <p className="quote-line-hint" id={noteId}>
                      {hint}
                    </p>
                  ) : null}
                </fieldset>
              );
            })}
          </div>

          <button
            className="quote-add"
            type="button"
            onClick={addItem}
            disabled={items.length >= MAX_QUOTE_ITEMS}
          >
            {items.length >= MAX_QUOTE_ITEMS ? (
              `حداکثر ${formatPersianNumber(MAX_QUOTE_ITEMS)} کالا در یک پیش‌فاکتور`
            ) : (
              <>
                <span aria-hidden="true">+</span> افزودن کالای جدید
              </>
            )}
          </button>
        </section>

        <aside
          className="quote-summary"
          id="quote-summary"
          ref={summaryRef}
          aria-labelledby="quote-contact-heading"
        >
          <div className="quote-total">
            <span className="quote-total-label">جمع تقریبی پیش‌فاکتور</span>
            <strong
              className={totals.hasAnyPriced ? undefined : "quote-total-empty"}
              aria-live="polite"
            >
              {totals.hasAnyPriced ? <Amount value={totals.totalToman} /> : "—"}
            </strong>
            <p>{totalStatus}</p>
            <details className="quote-method">
              <summary>این برآورد چطور محاسبه می‌شود؟</summary>
              <p>
                از داده‌های قیمت فعلی سایت: برای تن و کیلوگرم مستقیم، برای
                شاخه/عدد میلگرد بر اساس وزن تقریبی هر شاخه با فرمول استاندارد و
                طول ۱۲ متر، و برای تیرآهن، لوله فولادی و مفتول و سیم بر اساس آیتم
                دقیق انتخابی از فهرست قیمت سایت. این مبلغ نهایی نیست و قیمت و
                موجودی را واحد فروش تأیید می‌کند.
              </p>
            </details>
          </div>

          <div className="quote-summary-body">
            <h2 id="quote-contact-heading">
              <span className="quote-panel-index" aria-hidden="true">
                ۲
              </span>
              اطلاعات تماس
            </h2>
            <div className="quote-contact">
              <label className="quote-field">
                <span className="quote-field-label">نام و نام خانوادگی</span>
                <input
                  name="fullName"
                  type="text"
                  required
                  minLength={3}
                  autoComplete="name"
                  enterKeyHint="next"
                  aria-invalid={Boolean(errors.fullName)}
                  aria-describedby={errors.fullName ? "quote-name-error" : undefined}
                />
                <ErrorMessage id="quote-name-error" message={errors.fullName} />
              </label>
              <label className="quote-field">
                <span className="quote-field-label">شماره تماس</span>
                <input
                  name="phone"
                  type="tel"
                  inputMode="tel"
                  dir="ltr"
                  required
                  autoComplete="tel"
                  enterKeyHint="next"
                  placeholder="۰۹۱۲۱۲۳۴۵۶۷"
                  aria-invalid={Boolean(errors.phone)}
                  aria-describedby={errors.phone ? "quote-phone-error" : undefined}
                />
                <ErrorMessage id="quote-phone-error" message={errors.phone} />
              </label>
              <label className="quote-field">
                <span className="quote-field-label">شهر مقصد</span>
                <input
                  name="destination"
                  type="text"
                  required
                  autoComplete="address-level2"
                  enterKeyHint="done"
                  aria-invalid={Boolean(errors.destination)}
                  aria-describedby={
                    errors.destination ? "quote-destination-error" : undefined
                  }
                />
                <ErrorMessage
                  id="quote-destination-error"
                  message={errors.destination}
                />
              </label>
              {/* Closed, the textarea is still a form control: FormData reads it. */}
              <details className="quote-notes">
                <summary>افزودن توضیح تکمیلی (اختیاری)</summary>
                <label className="quote-field">
                  <span className="sr-only">توضیحات تکمیلی</span>
                  <textarea name="notes" rows={3} maxLength={1000} />
                </label>
              </details>
            </div>

            <div className="quote-consent">
              <p>{quoteDisclaimer}</p>
              <label>
                <input
                  name="acceptDisclaimer"
                  type="checkbox"
                  required
                  aria-invalid={Boolean(errors.acceptDisclaimer)}
                  aria-describedby={
                    errors.acceptDisclaimer ? "quote-disclaimer-error" : undefined
                  }
                />
                متن بالا را خواندم و می‌پذیرم.
              </label>
              <ErrorMessage
                id="quote-disclaimer-error"
                message={errors.acceptDisclaimer}
              />
            </div>

            <button className="quote-submit" type="submit">
              آماده‌سازی پیش‌فاکتور
            </button>
            <FormErrorAnnouncer message={announcer.message} />
            <p className="quote-privacy">
              اطلاعات این فرم فقط در مرورگر شما آماده می‌شود و به جایی ارسال
              نمی‌شود.
            </p>
            <a className="quote-call" href={salesPhone.href}>
              <PhoneIcon />
              سؤال دارید؟ واحد فروش
              <span dir="ltr">{salesPhone.label}</span>
            </a>
          </div>
        </aside>
      </div>

      {generatedQuote ? (
        <div className="quote-result">
          <QuoteDocument
            quote={generatedQuote}
            preparedText={prepared.preparedText}
            onCopy={prepared.copy}
            copyMessage={prepared.copyMessage}
          />
        </div>
      ) : null}

      <div
        className={dockHidden ? "quote-dock quote-dock--hidden" : "quote-dock"}
        role="group"
        aria-label="جمع و ادامه"
        aria-hidden={dockHidden}
        inert={dockHidden}
      >
        <a className="quote-dock-call" href={salesPhone.href} aria-label="تماس با واحد فروش">
          <PhoneIcon />
        </a>
        <span className="quote-dock-total">
          <small>جمع تقریبی</small>
          <strong>
            {totals.hasAnyPriced ? <Amount value={totals.totalToman} /> : "—"}
          </strong>
        </span>
        <a className="quote-dock-next" href="#quote-summary">
          ادامه
        </a>
      </div>
    </form>
  );
}
