import {
  renderEmailLayout,
  heading,
  paragraph,
  otpBoxes,
  notice,
  escapeHtml,
  BRAND,
} from './layout';

/**
 * Email verification code (Sign Up → Verify your email)
 * data: { otp, email }
 */
export const verifyEmailOtpTemplate = (data: Record<string, any>) =>
  renderEmailLayout({
    preheader: `Your ${BRAND.name} verification code is ${data?.otp}`,
    content: `
      ${heading('Verify your', 'email')}
      ${paragraph(
        `Enter the 6 digit code below in the app to verify <b style="color:${BRAND.text};">${escapeHtml(data?.email)}</b>.`
      )}
      ${otpBoxes(String(data?.otp ?? ''))}
      ${notice('This code expires in <b>5 minutes</b>. Please do not share it with anyone.')}
    `,
    footerNote: `If you didn't create a ${escapeHtml(BRAND.name)} account, you can safely ignore this email.`,
  });
