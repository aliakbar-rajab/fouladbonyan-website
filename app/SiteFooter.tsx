import GlassSurface from "./GlassSurface";
import { LightPillar } from "./LightPillar";
import {
  ArrowUpIcon,
  ChevronLeftBoldIcon,
  ClockFastIcon,
  MailIcon,
  MapPinIcon,
  PhoneIcon,
  WhatsAppIcon,
} from "./icons";
import { footerQuickLinks, siteConfig } from "./site-config";
import { Brand } from "./site-ui";

const persianYearFormatter = new Intl.DateTimeFormat("fa-IR-u-ca-persian", {
  year: "numeric",
  timeZone: "Asia/Tehran",
});

/*
 * Sales lines are judged by look, not order: repeated digits and round
 * endings read as "prettier" in Iranian phone-number culture. This maps
 * `siteConfig.contact.phones` indices to display slots so the prettiest
 * number (the one already used as the primary CTA number, index 0) anchors
 * the center, flanked by the next-prettiest, with the two plainer numbers
 * pushed to the outer edges.
 */
const phoneDisplayOrder = [3, 2, 0, 1, 4] as const;

type SiteFooterProps = {
  topHref?: string;
};

export function SiteFooter({ topHref = "#top" }: SiteFooterProps) {
  const workingHours = siteConfig.contact.workingHours;

  return (
    <footer className="site-footer" id="contact">
      <LightPillar placement="footer" />

      <div className="shell footer-shell">
        <div className="footer-primary">
          <GlassSurface
            className="fg-glass fg-glass--brand"
            effect="refraction"
          >
            <section className="footer-card footer-card--brand">
              {/* The raster logo carries dark lettering, which is unreadable on
                  this base -- the text lockup is the legible one here. */}
              <Brand href="/" />
              <p className="footer-brand-desc">
                تأمین تخصصی مقاطع فولادی ساختمانی و صنعتی با تضمین اصالت کالا و
                مشاوره فنی.
              </p>
              <a
                className="footer-whatsapp"
                href={siteConfig.contact.whatsappCommunityUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                <span className="footer-whatsapp-icon" aria-hidden="true">
                  <WhatsAppIcon />
                </span>
                <span>عضویت در کانال واتساپ</span>
              </a>
            </section>
          </GlassSurface>

          <GlassSurface
            className="fg-glass fg-glass--nav"
            effect="frosted"
          >
            <nav className="footer-card footer-card--nav" aria-labelledby="footer-nav-quick">
              <p className="footer-card-title" id="footer-nav-quick">
                دسترسی سریع
              </p>
              <ul className="footer-link-list">
                {footerQuickLinks.map((link) => (
                  <li key={link.href}>
                    <a href={link.href}>{link.label}</a>
                  </li>
                ))}
              </ul>
            </nav>
          </GlassSurface>

          <GlassSurface
            className="fg-glass fg-glass--nav"
            effect="frosted"
          >
            <nav className="footer-card footer-card--nav" aria-labelledby="footer-nav-mgmt">
              <p className="footer-card-title" id="footer-nav-mgmt">
                تماس با مدیریت
              </p>
              <ul className="footer-link-list footer-link-list--contacts">
                {siteConfig.contact.management.map((contact) => (
                  <li key={contact.href}>
                    <a href={contact.href}>
                      <span className="footer-contact-name">{contact.name}</span>
                      <span className="footer-contact-number" dir="ltr">
                        {contact.label}
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          </GlassSurface>

          <GlassSurface
            className="fg-glass fg-glass--cta"
            effect="refraction"
          >
            <section className="footer-card footer-card--cta">
              <span className="footer-cta-tag">مشاوره و خرید</span>
              <p className="footer-card-title">استعلام و پیش‌فاکتور</p>
              <p className="footer-cta-desc">
                کارشناسان فروش برای استعلام لحظه‌ای و صدور پیش‌فاکتور آماده‌اند.
              </p>
              <a className="footer-call" href={siteConfig.contact.phones[0].href} dir="ltr">
                <span className="footer-call-icon" aria-hidden="true">
                  <PhoneIcon />
                </span>
                <span>{siteConfig.contact.phones[0].label}</span>
              </a>
            </section>
          </GlassSurface>
        </div>

        <div className="footer-lines" id="phone-numbers">
          <div className="footer-lines-head">
            <p className="footer-lines-title">خطوط ارتباطی واحد فروش</p>
            {workingHours ? (
              <span className="footer-lines-hours">
                <ClockFastIcon /> ساعات کاری {workingHours}
              </span>
            ) : null}
            <a className="footer-lines-map" href="/contact/">
              نقشه و نشانی کامل
              <ChevronLeftBoldIcon />
            </a>
          </div>

          <ul className="footer-lines-list footer-lines-list--spread">
            {phoneDisplayOrder.map((phoneIndex) => {
              const phone = siteConfig.contact.phones[phoneIndex];
              return (
                <li key={phone.href}>
                  <GlassSurface
                    className={
                      phoneIndex === 0 ? "fg-pill fg-pill--primary" : "fg-pill"
                    }
                    variant="chip"
                  >
                    <a className="fg-pill-link" href={phone.href} dir="ltr">
                      {phone.label}
                    </a>
                  </GlassSurface>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="footer-base">
          <div className="footer-base-contact">
            {siteConfig.contact.officialEmail ? (
              <GlassSurface
                className="fg-chip fg-chip--link"
                variant="chip"
              >
                <a
                  className="fg-chip-content"
                  href={`mailto:${siteConfig.contact.officialEmail}`}
                  dir="ltr"
                >
                  <MailIcon />
                  {siteConfig.contact.officialEmail}
                </a>
              </GlassSurface>
            ) : null}
            <GlassSurface
              className="fg-chip"
              variant="chip"
            >
              <address className="fg-chip-content">
                <MapPinIcon />
                {`${siteConfig.business.city}، ${siteConfig.business.address}`}
              </address>
            </GlassSurface>
          </div>

          <div className="footer-base-legal">
            <span className="footer-copyright" suppressHydrationWarning>
              {`© ${persianYearFormatter.format(new Date())} ${siteConfig.brand.name} · کلیه حقوق محفوظ است.`}
            </span>
            <a href="/privacy/">حریم خصوصی</a>
            <a href="/terms/">شرایط استفاده</a>
            <a href="/shipping-delivery/">شرایط ارسال</a>
            <a href="/complaints/">ثبت شکایت</a>
            <a className="footer-top-link" href={topHref}>
              بازگشت به بالا <ArrowUpIcon />
            </a>
          </div>
        </div>
      </div>
    </footer>
  );
}
