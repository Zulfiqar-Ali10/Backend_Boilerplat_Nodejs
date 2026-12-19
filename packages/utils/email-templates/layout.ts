// Shared email layout. Set the brand per project (name comes from APP_NAME).

export const BRAND = {
  name: process.env.APP_NAME || 'App',
  primary: process.env.EMAIL_BRAND_COLOR || '#2563EB', // Buttons, highlights
  text: '#111827', // Headings
  body: '#374151', // Paragraph text
  muted: '#6B7280',
  background: '#F9FAFB', // Page background
  card: '#FFFFFF',
  border: '#E5E7EB',
  tint: '#EFF6FF', // Soft info panels
};

const HEADING_FONT = "'Inter', 'Helvetica Neue', Arial, sans-serif";
const BODY_FONT = "'Inter', 'Helvetica Neue', Arial, sans-serif";

/**
 * Escape user-provided values before inserting into HTML
 */
export const escapeHtml = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/**
 * Heading with the last word(s) in the brand color, e.g. "Verify your <email>"
 */
export const heading = (text: string, highlight?: string): string => `
  <h1 style="margin:0 0 12px; font-family:${HEADING_FONT}; font-size:30px; line-height:1.2; font-weight:700; color:${BRAND.text};">
    ${escapeHtml(text)}${highlight ? ` <span style="color:${BRAND.primary};">${escapeHtml(highlight)}</span>` : ''}
  </h1>`;

export const paragraph = (html: string): string => `
  <p style="margin:0 0 16px; font-family:${BODY_FONT}; font-size:15px; line-height:1.6; color:${BRAND.body};">
    ${html}
  </p>`;

/**
 * 6-digit code rendered as separate boxes (like the Verify Email screen)
 */
export const otpBoxes = (otp: string): string => {
  const digits = escapeHtml(otp).split('');
  const cells = digits
    .map(
      digit => `
        <td style="padding:0 4px;">
          <div style="width:44px; height:52px; line-height:52px; text-align:center; background:${BRAND.card}; border:1.5px solid ${BRAND.primary}; border-radius:12px; font-family:${BODY_FONT}; font-size:24px; font-weight:700; color:${BRAND.text};">
            ${digit}
          </div>
        </td>`
    )
    .join('');

  return `
    <table role="presentation" cellpadding="0" cellspacing="0" align="center" style="margin:24px auto 8px;">
      <tr>${cells}</tr>
    </table>`;
};

export const button = (label: string, url: string): string => `
  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:24px 0 8px;">
    <tr>
      <td align="center" style="border-radius:14px; background:${BRAND.primary};">
        <a href="${escapeHtml(url)}" target="_blank" style="display:block; padding:16px 24px; font-family:${BODY_FONT}; font-size:16px; font-weight:600; color:#FFFFFF; text-decoration:none; border-radius:14px;">
          ${escapeHtml(label)}
        </a>
      </td>
    </tr>
  </table>`;

/**
 * Soft tinted info panel (e.g. expiry notice)
 */
export const notice = (html: string): string => `
  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:20px 0 4px;">
    <tr>
      <td style="background:${BRAND.tint}; border-radius:12px; padding:14px 16px; font-family:${BODY_FONT}; font-size:13px; line-height:1.5; color:${BRAND.body}; text-align:center;">
        ${html}
      </td>
    </tr>
  </table>`;

/**
 * Wrap content in the branded layout
 */
export const renderEmailLayout = (options: {
  preheader: string;
  content: string;
  footerNote?: string;
}): string => {
  const logoUrl = process.env.EMAIL_LOGO_URL;
  const year = new Date().getFullYear();

  const logo = logoUrl
    ? `<img src="${escapeHtml(logoUrl)}" width="48" height="48" alt="${BRAND.name}" style="display:block; border:0; border-radius:12px;" />`
    : `<div style="width:48px; height:48px; line-height:48px; text-align:center; background:${BRAND.primary}; border-radius:12px; font-family:${HEADING_FONT}; font-size:22px; font-weight:700; color:#FFFFFF;">${escapeHtml(BRAND.name.charAt(0).toUpperCase())}</div>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="color-scheme" content="light" />
  <title>${BRAND.name}</title>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&display=swap" rel="stylesheet" />
</head>
<body style="margin:0; padding:0; background:${BRAND.background};">
  <!-- Preheader (inbox preview text) -->
  <div style="display:none; max-height:0; overflow:hidden; opacity:0;">${escapeHtml(options.preheader)}</div>

  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${BRAND.background}; padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;">

          <!-- Logo -->
          <tr>
            <td style="padding:0 4px 20px;">
              <table role="presentation" cellpadding="0" cellspacing="0">
                <tr>
                  <td>${logo}</td>
                  <td style="padding-left:12px; font-family:${HEADING_FONT}; font-size:20px; font-weight:700; color:${BRAND.text};">${BRAND.name}</td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Card -->
          <tr>
            <td style="background:${BRAND.card}; border:1px solid ${BRAND.border}; border-radius:24px; padding:36px 32px;">
              ${options.content}
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding:24px 8px 0; font-family:${BODY_FONT}; font-size:12px; line-height:1.6; color:${BRAND.muted}; text-align:center;">
              ${options.footerNote ? `${options.footerNote}<br/><br/>` : ''}
              © ${year} ${BRAND.name}. All rights reserved.
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
};
