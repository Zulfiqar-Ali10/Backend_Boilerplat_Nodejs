import {
  renderEmailLayout,
  heading,
  paragraph,
  button,
  escapeHtml,
  BRAND,
} from './layout';

/**
 * Welcome email after sign-up
 * data: { name?, url? }
 */
export const welcomeTemplate = (data: Record<string, any>) =>
  renderEmailLayout({
    preheader: `Welcome to ${BRAND.name}`,
    content: `
      ${heading('Welcome to', BRAND.name)}
      ${paragraph(
        `Hi ${escapeHtml(data?.name || 'there')}, we're glad you're here.`
      )}
      ${paragraph('Complete your profile to get started. It only takes a minute.')}
      ${data?.url ? button('Complete Your Profile', data.url) : ''}
    `,
    footerNote: 'Questions? Just reply to this email.',
  });
