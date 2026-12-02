import { ContactLink } from "./ContactLink";
import { PhoneIcon, WhatsAppIcon } from "./icons";
import { siteConfig } from "./site-config";
import { QUOTE_FORM_HREF } from "./site-route";

export function Brand({
  headerLogo = false,
  href = "#top",
}: {
  headerLogo?: boolean;
  href?: string;
}) {
  /*
   * The supplied logo is a stacked lockup: the BD monogram sits above the
   * Persian wordmark, and that wordmark is drawn in black and gold for a light
   * background. Printed whole onto the black header it was both too tall to
   * size a bar around and half-invisible, which is what the old triple
   * drop-shadow was compensating for. The header therefore uses the monogram
   * alone (cropped to its own asset) and sets the name in type, which reads at
   * any size and needs no rim light. Everywhere the logo lands on white -- the
   * quote document, the 404 page -- the full lockup is still the right file.
   */
  return (
    <a
      className={`brand${headerLogo ? " brand-header-logo" : ""}`}
      href={href}
      aria-label="بنیان فولاد داریا، صفحه اصلی"
    >
      {headerLogo ? (
        /*
         * Two copies at 3x their display width (scripts/optimize-images.mjs):
         * the bar shows the mark about 40 CSS px wide up to 900px and about
         * 110 px above it (--header-mark-h in header.css). No raised fetch
         * priority: the hero photo is the page's LCP and this should not
         * compete with it for the first bytes.
         */
        <picture>
          <source
            type="image/avif"
            srcSet="/brand/bonyan-foulad-daria-mark-120.avif 120w, /brand/bonyan-foulad-daria-mark-330.avif 330w"
            sizes="(max-width: 900px) 40px, 110px"
          />
          <img
            className="brand-mark-img"
            src="/brand/bonyan-foulad-daria-mark-330.webp"
            srcSet="/brand/bonyan-foulad-daria-mark-120.webp 120w, /brand/bonyan-foulad-daria-mark-330.webp 330w"
            sizes="(max-width: 900px) 40px, 110px"
            alt=""
            width="571"
            height="603"
            decoding="async"
          />
        </picture>
      ) : (
        <span className="brand-mark" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
      )}
      <span className="brand-copy">
        <strong>بنیان فولاد داریا</strong>
        <span>BONYAN FOULAD DARIA</span>
      </span>
    </a>
  );
}

export function SectionTitle({
  eyebrow,
  title,
  description,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
}) {
  return (
    <div className="section-heading">
      {eyebrow ? <span>{eyebrow}</span> : null}
      <h2>{title}</h2>
      {description ? <p>{description}</p> : null}
    </div>
  );
}

export function CatalogLoadMessage({
  status,
  subject,
}: {
  status: "loading" | "error";
  subject: string;
}) {
  if (status === "error") {
    return (
      <p className="catalog-load-state" role="alert">
        دریافت {subject} ممکن نشد. لطفاً صفحه را دوباره بارگذاری کنید.
      </p>
    );
  }
  return (
    <p className="catalog-load-state" role="status">
      در حال دریافت {subject}…
    </p>
  );
}

export function MobileActionsBar({
  useContactLink = false,
  actionHref = QUOTE_FORM_HREF,
  actionLabel = "درخواست پیش‌فاکتور",
  actionExternal = false,
}: {
  useContactLink?: boolean;
  actionHref?: string;
  actionLabel?: string;
  actionExternal?: boolean;
} = {}) {
  const callContent = (
    <>
      <PhoneIcon className="mobile-action-icon" />
      تماس
    </>
  );

  return (
    <div className="mobile-actions" role="group" aria-label="اقدام‌های سریع">
      {useContactLink ? (
        <ContactLink>{callContent}</ContactLink>
      ) : (
        <a href={siteConfig.contact.phones[0].href}>{callContent}</a>
      )}
      <a
        href={siteConfig.contact.whatsappCommunityUrl}
        target="_blank"
        rel="noopener noreferrer"
      >
        <WhatsAppIcon className="mobile-action-icon" />
        واتساپ
      </a>
      <a
        href={actionHref}
        target={actionExternal ? "_blank" : undefined}
        rel={actionExternal ? "noopener noreferrer" : undefined}
      >
        {actionLabel}
      </a>
    </div>
  );
}
